import { createWorkHost } from './lib/work-files.js';
import { createWorkStore, modelForWork, workReport } from './lib/work-items.js';
import { deliveryReport } from './lib/report.js';
import { passedLine } from './lib/acceptance.js';
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools';
import { workspaceRequestRejection } from './lib/access.js';
import { checkReview, openProject, overview, preparation, prepareReviewRecord, sealTask, startTask, taskDiff } from './lib/flow.js';
import { documentPreview, draft, initialization, prdImport } from './lib/handoff.js';
import { approveRun, createRunStore, readArtifact, reportProgress, runLifecycle, runPrompt } from './lib/runs.js';
import { activeVersion, busyJob, createDeliveryStore, deliveryCandidate, deliveryPrompt, editDelivery, endDeliveryTurn,
  reportDelivery, viewDelivery } from './lib/versioned-delivery.js';
import { randomUUID } from 'node:crypto';
import { digest, ProjectError } from './lib/workspace.js';
import { resolveWorkspace, resolveSessionWorkspace, assertWorkspaceCurrent, assertSessionEnvironment, assertBinding } from './lib/host-workspace.js';
import { confirmApproval, formalBaseline } from './lib/approvals.js';
import { commandEvidence, readReceipt, readSavedArtifact, recentDeliveries, recordHandoff, recordReceipt } from './lib/delivery.js';

export const name = 'yansu';
export const inject = ['tools', 'workspaceRegistry', 'workingDirectory', 'webServer', 'connection', 'agents', 'sessionController'];
const preparationActions = ['requirements', 'design', 'plan'];
const actions = ['overview', 'initialize', 'importPrd', 'revisePrd', 'rules', ...preparationActions, 'diff', 'start', 'review'];
const taskId = /^TASK-\d+$/;
const writes = new Set(['workEdit', 'deliveryEdit', 'runStart', 'runControl', 'runApprove', 'confirmApproval', 'sealTask', 'saveHandoff']);
const runControls = new Set(['pause', 'resume', 'stop', 'sendFailed']);

const intakeActions = new Set(['create', 'update', 'organize']);
const dispatchActions = new Set([...intakeActions, 'prepare', 'recheck', 'design', 'plan', 'develop', 'retry', 'resolveInput']);
const itemList = properties => ({
  type: 'array', items: { type: 'object', additionalProperties: false, properties },
});
const string = { type: 'string', required: true };
const strings = { type: 'array', items: { type: 'string' }, required: true };

async function run(path, input, signal) {
  const project = await openProject(path, signal);
  if (input.expected && input.expected !== project.token) throw new ProjectError('工程文档版本已变化，请刷新后重新预览。', 409);
  if (input.action === 'overview') return overview(project);
  if (input.action === 'initialize') return initialization(project);
  if (input.action === 'importPrd' || input.action === 'revisePrd') return prdImport(project);
  if (input.action === 'rules') return { token: project.token, paths: project.paths };
  if (preparationActions.includes(input.action)) return preparation(project, input.action, input);
  if (input.action === 'diff') return taskDiff(project, input, signal);
  if (!taskId.test(input.taskId ?? '')) throw new ProjectError('需要有效的 TASK ID。');
  if (input.action === 'start') return startTask(project, input);
  if (input.action !== 'review') throw new ProjectError('未知操作。');
  const result = await checkReview(project, input, signal);
  if (input.expectedReview && input.expectedReview !== result.reviewToken) throw new ProjectError('候选代码或审核证据已变化，请重新验收。', 409);
  return result;
}

function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(data));
}

async function readInput(req, limit = 128 * 1024) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new ProjectError('请使用 JSON 提交运行请求。', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ProjectError('运行请求过大。', 413);
    chunks.push(chunk);
  }
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (input && typeof input === 'object' && !Array.isArray(input)) return input;
  } catch { /* Report invalid JSON to the caller. */ }
  throw new ProjectError('运行请求格式无效。');
}

function fromQuery(url) {
  const param = key => url.searchParams.get(key) ?? undefined;
  const list = param('selected');
  return {
    action: param('action') ?? 'overview', ref: param('ref'), taskId: param('taskId'), owner: param('owner'),
    expected: param('expected'), expectedReview: param('expectedReview'),
    mode: param('mode'), revise: param('revise') === '1',
    selected: list && /^(\d+,)*\d+$/.test(list) ? list.split(',').map(Number) : [],
  };
}

export function apply(ctx) {
  const assignments = new Map();
  const runs = createRunStore();
  const deliveries = createDeliveryStore();
  const work = createWorkStore({
    check: workspace => assertWorkspaceCurrent(ctx.workspaceRegistry, workspace),
    model: () => modelForWork(ctx),
    host: createWorkHost(ctx),
    warn: (...args) => ctx.logger('yansu').warn(...args),
  });
  ctx.effect(() => () => work.dispose());
  const dispatching = new Set();
  const developmentKey = (task, session) => digest([task, session]);
  const activeAgent = id => (id && ctx.agents.get(id))?.status === 'running';
  async function workspaceDeliveryView(path, data, id, signal) {
    const view = viewDelivery(data, id);
    const selected = view.version;
    if (selected?.rounds.length && !selected.job && !selected.readOnly) {
      try {
        selected.stale = await deliveryCandidate(path, selected, signal) !== selected.rounds.at(-1).candidate;
      } catch (error) {
        selected.stale = true;
        selected.snapshotError = error.message;
      }
    }
    if (selected?.readOnly) {
      const current = activeVersion(data);
      if (current?.rounds?.length && !current.job) {
        const row = view.versions.find(v => v.id === current.id);
        try { row.stale = await deliveryCandidate(path, current, signal) !== current.rounds.at(-1).candidate; }
        catch { row.stale = true; }
      }
    }
    return view;
  }

  async function guardDelivery(path) {
    const data = await deliveries.load(path);
    const job = activeVersion(data)?.job;
    if (busyJob(job) || activeAgent(job?.sessionId)) throw new ProjectError('当前 PRD 版本正在执行交付。', 409);
  }

  async function checkSession(workspace, session, starting = false) {
    await assertSessionEnvironment(workspace, session, starting);
    const current = await resolveSessionWorkspace(ctx.workspaceRegistry, session.id, ctx.workingDirectory.get(session));
    assertBinding(current, workspace.binding);
    if (workspace.sessionIds.includes(session.id)) assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, session.id);
  }

  function checkRun(workspace, run) {
    assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, run.sessionId);
    if (run.binding !== undefined) assertBinding(workspace, run.binding);
  }

  async function dispatchDelivery(workspace, version) {
    const job = version?.job;
    if (!job || job.status !== 'dispatching' || job.sessionId || dispatching.has(job.id)) return;
    dispatching.add(job.id);
    try {
      assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
      const candidate = job.phase === 'verify' ? await deliveryCandidate(workspace.root, version) : undefined;
      assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
      const { sessionId } = await ctx.sessionController.create({ workspaceId: workspace.id });
      assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, sessionId);
      const data = await deliveries.change(workspace.root, draft => {
        const target = activeVersion(draft)?.job;
        if (target?.id !== job.id || target.status !== 'dispatching' || target.sessionId) return false;
        assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, sessionId);
        target.binding = workspace.binding;
        target.sessionId = sessionId;
        target.sessions = [...target.sessions, { phase: target.phase, id: sessionId }].slice(-30);
        target.candidate = candidate;
        target.updatedAt = Date.now();
        return true;
      });
      const current = activeVersion(data);
      if (current?.job?.id !== job.id || current.job.sessionId !== sessionId) return;
      assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, sessionId);
      const result = await ctx.sessionController.prompt({
        requestId: randomUUID(), sessionId, mode: 'queue',
        content: [{ type: 'text', text: deliveryPrompt(current, data.versions.find(row => row.id === current.basedOn)?.requirements) }],
      }, new AbortController().signal);
      if (!result.accepted) throw new ProjectError('Harness 未接受交付会话。');
    } catch (error) {
      assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
      await deliveries.change(workspace.root, draft => {
        const current = activeVersion(draft);
        if (current?.job?.id !== job.id || current.job.status !== 'dispatching') return false;
        assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
        current.job.status = 'waiting';
        current.job.reason = `无法启动会话：${String(error.message ?? error).slice(0, 500)}`;
        return true;
      });
    } finally {
      dispatching.delete(job.id);
    }
  }

  function queueDelivery(workspace, version) {
    dispatchDelivery(workspace, version).catch(error => ctx.logger('yansu').warn('启动版本会话失败', error));
  }
  async function sessionWorkspace(exec) {
    if (!exec.agent) throw new ToolContextUnavailableError('研序需要当前工作区会话。');
    const session = exec.agent.session;
    try {
      const workspace = await resolveSessionWorkspace(ctx.workspaceRegistry, session.id, ctx.workingDirectory.get(session));
      await assertSessionEnvironment(workspace, session);
      if (workspace.sessionIds.includes(session.id)) assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, session.id);
      return { workspace, session };
    } catch (error) {
      if (error instanceof ProjectError) throw new ToolArgsError([error.message]);
      throw error;
    }
  }
  function release(session) {
    for (const [workspace, assignment] of assignments) {
      if (assignment.session === session) assignments.delete(workspace);
    }
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end') release(session);
    if (!['turn/start', 'turn/end'].includes(event.type)) return;
    const owner = ctx.workspaceRegistry.list().find(item => item.sessionIds.includes(session.id));
    if (!owner) return;
    let workspace;
    try {
      workspace = resolveWorkspace(ctx.workspaceRegistry, owner);
      assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, session.id);
    } catch (error) {
      ctx.logger('yansu').warn('忽略不支持的工作区会话事件', error);
      return;
    }
    let advanced = false;
    deliveries.change(workspace.root, async draft => {
      const current = activeVersion(draft);
      const job = current?.job;
      if (!job || job.sessionId !== session.id) return false;
      assertBinding(workspace, job.binding);
      await checkSession(workspace, session, event.type === 'turn/start');
      if (event.type === 'turn/end') {
        if (job.phase === 'verify' && job.status === 'submitted') {
          try {
            if (job.candidate !== await deliveryCandidate(workspace.root, current)) {
              throw new ProjectError('提交验收结果后候选实现发生变化，请复验。');
            }
          } catch (error) {
            await checkSession(workspace, session);
            job.status = 'waiting';
            job.reason = String(error.message ?? error).slice(0, 500);
            return true;
          }
        }
        await checkSession(workspace, session);
        advanced = endDeliveryTurn(current, session.id);
        return advanced;
      }
      if (job.status !== 'dispatching') return false;
      job.status = 'running';
      job.startedAtSeq = session.seq;
      job.updatedAt = Date.now();
      return true;
    }).then(data => {
      if (advanced) queueDelivery(workspace, activeVersion(data));
    }).catch(error => ctx.logger('yansu').warn('更新版本执行状态失败', error));
    runs.session(workspace.root, session.id, async run => {
      checkRun(workspace, run);
      await checkSession(workspace, session, event.type === 'turn/start');
      if (event.type === 'turn/start' && ['pausing', 'paused', 'stopped'].includes(run.status)) {
        ctx.agents.get(session.id)?.cancel({ kind: 'user' }, { keepInbox: false });
      }
      return runLifecycle(run, event.type);
    }).catch(error => ctx.logger('yansu').warn('更新交付运行失败', error));
  });
  ctx.on('session/disposed', release);

  ctx.tools.register(defineTool({
    name: 'yansu_delivery_progress',
    description: 'Submit a versioned 研序 delivery result. Accepts only the assigned phase session. Verification requires actual evidence for every active PRD requirement.',
    parameters: {
      runId: string,
      action: { type: 'string', required: true, enum: ['analyze', 'design', 'plan', 'startTask', 'finishTask', 'implemented', 'verified', 'requestInput', 'block'] },
      detail: { type: 'string', description: 'Specific question or reason when blocked' },
      requirement: { type: 'string', description: 'Requirement ID for a cooperation request' },
      kind: { type: 'string', enum: ['approval', 'info'], description: 'Type of cooperation requested' },
      task: { type: 'integer', description: 'Current task number' },
      requirements: itemList({ title: string, description: string, excerpt: string, sourceId: { type: 'string' }, unchanged: { type: 'boolean' },
        criterion: { type: 'string' }, question: { type: 'string' }, suggestion: { type: 'string' } }),
      designs: itemList({ requirement: string, detail: string }),
      tasks: itemList({
        title: string, acceptance: string, requirements: strings, files: strings,
        dependencies: { type: 'array', items: { type: 'integer' }, required: true },
      }),
      files: { type: 'array', items: { type: 'string' }, description: 'Actual changed files for implemented' },
      proofs: itemList({ requirement: string, condition: { type: 'integer' }, test: { type: 'string' } }),
      checks: itemList({
        requirement: string, condition: { type: 'integer' }, result: { ...string, enum: ['PASS', 'FAIL', 'UNVERIFIED'] },
        actual: string, evidence: string, command: { type: 'string' },
      }),
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(input, exec) {
      const { workspace, session } = await sessionWorkspace(exec);
      try {
        await deliveries.change(workspace.root, async data => {
          exec.signal?.throwIfAborted();
          const version = activeVersion(data);
          const baseline = data.versions.find(row => row.id === version?.basedOn)?.requirements;
          const commandFor = (command, test) => commandEvidence(session, { command }, version?.job?.startedAtSeq ?? 0,
            workspace.root, output => passedLine(output, test));
          assertBinding(workspace, version?.job?.binding);
          const changed = await reportDelivery(workspace.root, version, session.id, input, exec.signal, commandFor, baseline);
          await checkSession(workspace, session);
          return changed;
        });
        return '已记录。请结束当前阶段；研序会按交付状态推进。';
      } catch (error) {
        if (error instanceof ProjectError) throw new ToolArgsError([error.message]);
        throw error;
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'yansu_workflow',
    description: 'Read-only project workflow checks for 研序 in a registered workspace. Git is required only for diffs. Checks authoring plans, task diffs, assignment readiness and independent review evidence. Call again with expected before an approved document edit.',
    parameters: {
      action: { type: 'string', enum: actions, required: true, description: 'Workflow action' },
      taskId: { type: 'string', description: 'TASK-NNN for start and review' },
      owner: { type: 'string', description: 'Assignment owner for start' },
      ref: { type: 'string', description: 'Git baseline for diff' },
      expected: { type: 'string', description: 'Document snapshot token from preview' },
      expectedReview: { type: 'string', description: 'Evidence snapshot token for review' },
      revise: { type: 'boolean', description: 'Include existing designs for a revision review' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(input, exec) {
      const { workspace, session } = await sessionWorkspace(exec);
      try {
        const result = await run(workspace.root, input, exec.signal);
        if (input.action === 'start' && input.expected && result.ready) {
          await runs.withoutActiveRun(workspace.root, async () => {
            await guardDelivery(workspace.root);
            await work.idle(workspace);
            const assignment = assignments.get(workspace.id);
            if (assignment && (assignment.session !== session || assignment.taskId !== input.taskId)) {
              throw new ProjectError(`当前工作区正在分派 ${assignment.taskId}，请等待该会话结束后刷新。`, 409);
            }
            await checkSession(workspace, session);
            assignments.set(workspace.id, { session, taskId: input.taskId });
            await recordReceipt(workspace.root, 'development', developmentKey(input.taskId, session.id), {
              taskId: input.taskId, actor: result.assignee, sessionId: session.id, at: new Date().toISOString(),
            });
          });
        }
        return JSON.stringify(result);
      } catch (error) {
        if (error instanceof ProjectError) throw new ToolArgsError([error.message]);
        throw error;
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'yansu_review_record',
    description: 'Prepare an independent 研序 review record from actual test results. Returns the exact Markdown to write after confirmation. Does not write files.',
    parameters: {
      taskId: { type: 'string', required: true, description: 'TASK-NNN for the review' },
      expected: { type: 'string', required: true, description: 'Document snapshot token from yansu_workflow action=review' },
      expectedReview: { type: 'string', required: true, description: 'Evidence snapshot token, reviewToken from the initial review before running tests' },
      testResult: { type: 'string', enum: ['PASS', 'FAIL'], required: true, description: 'Actual test outcome' },
      evidence: { type: 'string', required: true, description: 'Actual test summary, manual checks, or a CI reference' },
      commandCallId: { type: 'string', description: 'Last foreground Bash test call ID, if validated in the Harness session' },
      verdict: { type: 'string', enum: ['PASS', 'FAIL'], required: true, description: 'Independent review verdict' },
      openIssues: { type: 'number', required: true, description: 'Count of open P0 and P1 issues' },
      release: { type: 'string', description: 'Release handoff, when applicable' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(input, exec) {
      if (!taskId.test(input.taskId)) throw new ToolArgsError(['需要有效的 TASK ID。']);
      const { workspace, session } = await sessionWorkspace(exec);
      if (await readReceipt(workspace.root, 'development', developmentKey(input.taskId, session.id))) {
        throw new ToolArgsError(['请在独立审核会话记录测试结果。']);
      }
      try {
        const project = await openProject(workspace.root, exec.signal);
        const command = input.commandCallId && commandEvidence(session, { callId: input.commandCallId }, 0, project.root);
        if (command && command.exitCode !== 0 && input.testResult === 'PASS') throw new ProjectError('实际测试未通过。', 409);
        const actual = command ? { ...input, evidence: input.evidence + '｜Harness ' + command.command +
          '，退出码 ' + command.exitCode + '，调用 ' + command.callId } : input;
        return JSON.stringify(await prepareReviewRecord(project, actual, session.id, exec.signal));
      } catch (error) {
        if (error instanceof ProjectError) throw new ToolArgsError([error.message]);
        throw error;
      }
    },
  }));

  ctx.tools.register(defineTool({
    name: 'yansu_run_progress',
    description: 'Record a 研序 quick or PRD delivery run. Use this tool only in the execution session for the stated run ID. Report actual progress and validation evidence.',
    parameters: {
      runId: { type: 'string', required: true, description: 'Run ID shown in the delivery prompt' },
      action: { type: 'string', enum: ['design', 'plan', 'startTask', 'finishTask', 'verify', 'block', 'finish'],
        required: true, description: 'Next progress update' },
      detail: { type: 'string', description: 'Design, blocking question or final delivery summary' },
      task: { type: 'integer', description: 'Task number returned by plan' },
      tasks: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        title: { type: 'string', required: true }, acceptance: { type: 'string', required: true },
        reqs: { type: 'array', required: true, items: { type: 'string' } },
      } }, description: 'Implementation tasks in dependency order' },
      evidence: { type: 'string', description: 'Verification details and outcome' },
      method: { type: 'string', enum: ['command', 'manual'], description: 'Verification method for finish' },
      testResult: { type: 'string', enum: ['PASS', 'FAIL'], description: 'Actual verification result for finish' },
      commands: { type: 'array', items: { type: 'string' }, description: 'Exact foreground Bash test commands, declared during verify' },
      checks: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {
        req: { type: 'string', required: true }, evidence: { type: 'string', required: true }, command: { type: 'string' },
      } }, description: 'For PRD finish, each REQ ID, its validation evidence and the matching registered command, when automated' },
      files: { type: 'array', items: { type: 'string' }, description: 'Paths of final artifacts, relative to the workspace' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(input, exec) {
      const { workspace, session } = await sessionWorkspace(exec);
      try {
        const updated = await runs.update(workspace.root, input.runId, async run => {
          exec.signal?.throwIfAborted();
          if (run.sessionId !== session.id) throw new ProjectError('请在这次交付的执行会话报告进度。', 403);
          const project = await openProject(workspace.root, exec.signal);
          const commands = input.action === 'finish' && input.method === 'command' && run.verification
            ? (run.verification.commands ?? []).map(command => commandEvidence(session, { command }, run.verification.since, project.root)) : [];
          checkRun(workspace, run);
          const changed = await reportProgress(workspace.root, run, input, { project, commands, seq: session.seq });
          await checkSession(workspace, session);
          return changed;
        });
        return JSON.stringify(updated);
      } catch (error) {
        if (error instanceof ProjectError) throw new ToolArgsError([error.message]);
        throw error;
      }
    },
  }));

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/yansu/api',
    auth: 'required',
    async handler(req, res, peer) {
      const status = workspaceRequestRejection(ctx.connection, req, peer);
      if (status !== undefined) return send(res, status, { error: '请在 DeepSeek Harness 中打开研序。' });
      const url = new URL(req.url, 'http://local');
      const action = url.searchParams.get('action');
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      try {
        const method = writes.has(action) ? 'POST' : 'GET';
        if (req.method !== method) return send(res, 405, { error: '此操作不支持该请求方式。' });
        if (action === 'workspaces') {
          return send(res, 200, ctx.workspaceRegistry.list().map(row => {
            const { id, title, sessionIds } = row;
            try {
              return { id, title, sessionIds, binding: resolveWorkspace(ctx.workspaceRegistry, row).binding };
            } catch (error) {
              if (!(error instanceof ProjectError)) throw error;
              return { id, title, sessionIds };
            }
          }));
        }
        const id = url.searchParams.get('workspace');
        const workspace = resolveWorkspace(ctx.workspaceRegistry, ctx.workspaceRegistry.get(id), id);
        if (writes.has(action) || url.searchParams.has('binding')) assertBinding(workspace, url.searchParams.get('binding'));
        const body = async () => {
          const input = await readInput(req, action === 'workEdit' ? 20 * 1024 * 1024 : undefined);
          assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
          return input;
        };
        if (action === 'workItems' || action === 'workReport') {
          assertBinding(workspace, url.searchParams.get('binding'));
          const view = await work.view(workspace, url.searchParams.get('item'),
            action === 'workItems' ? url.searchParams.get('knownRevision') : undefined);
          if (action === 'workReport') {
            if (!view.item) throw new ProjectError('请选择事项。', 400);
            return send(res, 200, { markdown: workReport(view.item) });
          }
          return send(res, 200, view);
        }
        if (action === 'workEdit') {
          const input = await body();
          const dispatch = ['start', 'resume', 'apply'].includes(input.action);
          // All three execution paths enter the same per-root queue before taking a slot.
          const result = dispatch ? await runs.withoutActiveRun(workspace.root, async () => {
            await guardDelivery(workspace.root);
            if (assignments.has(workspace.id) || (await openProject(workspace.root, abort.signal)).active.length) {
              throw new ProjectError('工作区已有旧版开发任务，请先结束该任务。', 409);
            }
            abort.signal.throwIfAborted();
            return work.edit(workspace, input);
          }) : await work.edit(workspace, input);
          return send(res, 200, { result });
        }
        if (action === 'session') {
          assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, url.searchParams.get('session'));
          return send(res, 200, { ok: true });
        }
        if (action === 'versionDelivery' || action === 'report') {
          let data = await deliveries.load(workspace.root);
          const job = activeVersion(data)?.job;
          const inactive = current => current && current.id === job.id && !dispatching.has(current.id) &&
            busyJob(current) && !activeAgent(current.sessionId) && Date.now() - current.updatedAt > 60_000;
          if (job && inactive(job)) data = await deliveries.change(workspace.root, draft => {
            const current = activeVersion(draft);
            if (!inactive(current?.job)) return false;
            assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
            current.job.status = 'waiting';
            current.job.reason = '上次执行已中断，请继续本阶段。';
            return true;
          });
          const view = await workspaceDeliveryView(workspace.root, data, url.searchParams.get('version'), abort.signal);
          const selected = view.version;
          if (action === 'report') {
            if (!selected || selected.id !== url.searchParams.get('version') || !selected.rounds.length) throw new ProjectError('没有可导出的验收记录。', 404);
            const state = selected.readOnly ? '历史记录，未核对当前文件' : selected.job ? '本轮尚未结项'
              : selected.stale ? '候选已变化或无法读取，需重新验收' : '上轮已通过，候选指纹一致';
            return send(res, 200, { markdown: deliveryReport(selected, state) });
          }
          return send(res, 200, view);
        }
        if (action === 'deliveryEdit') {
          const input = await body();
          const dispatch = dispatchActions.has(input.action) && !(input.action === 'resolveInput' && input.decision === 'reject');
          let data;
          const edit = async () => {
            data = await deliveries.change(workspace.root, async draft => {
              abort.signal.throwIfAborted();
              const current = activeVersion(draft);
              const target = draft.versions.find(row => row.id === input.version);
              const guard = input.action === 'delete' && target !== current ? target : current;
              if (activeAgent(guard?.job?.sessionId)) throw new ProjectError('请等待当前会话停止。', 409);
              const intake = intakeActions.has(input.action) || input.action === 'retry' && current?.job?.phase === 'intake';
              if (dispatch && !intake) {
                const project = await openProject(workspace.root, abort.signal);
                if (assignments.has(workspace.id) || project.active.length) {
                  throw new ProjectError('工作区已有旧版开发任务，请先结束该任务。', 409);
                }
              }
              const candidate = input.action === 'attest' && target?.tasks ? await deliveryCandidate(workspace.root, target, abort.signal) : null;
              const changed = editDelivery(draft, input, candidate);
              if (input.action === 'develop') await deliveryCandidate(workspace.root, target, abort.signal);
              assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
              return changed;
            });
          };
          if (dispatch) await runs.withoutActiveRun(workspace.root, async () => {
            await work.idle(workspace);
            await edit();
          });
          else await edit();
          if (dispatch) queueDelivery(workspace, activeVersion(data));
          return send(res, 200, await workspaceDeliveryView(workspace.root, data, undefined, abort.signal));
        }
        if (action === 'runs') {
          const saved = await runs.list(workspace.root);
          const current = saved.find(run => ['running', 'pausing', 'dispatching'].includes(run.status));
          if (current && !activeAgent(current.sessionId)) {
            const recovered = await runs.update(workspace.root, current.id, run => {
              assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
              return runLifecycle(run, 'recover', activeAgent(run.sessionId));
            });
            if (recovered) return send(res, 200, [recovered, ...saved.filter(run => run.id !== recovered.id)]);
          }
          return send(res, 200, saved);
        }
        if (action === 'runStart') {
          const { mode, title, sessionId, intake, baselineKey } = await body();
          assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, sessionId);
          if (typeof sessionId !== 'string' || !workspace.sessionIds.includes(sessionId) || activeAgent(sessionId)) {
            throw new ProjectError('请选择此工作区中的新执行会话。', 409);
          }
          if (typeof intake !== 'string' || intake.length > 8000 || mode === 'quick' && !intake.trim()) {
            throw new ProjectError('请填写明确的实现目标和验收条件。');
          }
          const project = await openProject(workspace.root, abort.signal);
          const baseline = mode === 'prd' ? formalBaseline(project) : null;
          if (baseline && (baseline.key !== baselineKey || intake.trim())) {
            throw new ProjectError('请刷新并确认当前 PRD。补充需求需先更新基线。', 409);
          }
          const run = await runs.start(workspace.root, { mode, title, sessionId, baseline, binding: workspace.binding }, async () => {
            abort.signal.throwIfAborted();
            await guardDelivery(workspace.root);
            await work.idle(workspace);
            assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, sessionId);
            if (assignments.has(workspace.id) || project.active.length) throw new ProjectError('工作区已有开发任务，请先完成现有任务。', 409);
          });
          return send(res, 200, { run, prompt: runPrompt(run, { intake }) });
        }
        if (action === 'confirmApproval') {
          const input = await body();
          const approval = await runs.withoutActiveRun(workspace.root, async () => {
            const project = await openProject(workspace.root, abort.signal);
            assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
            return confirmApproval(project, input);
          });
          return send(res, 200, { approval });
        }
        if (action === 'runApprove') {
          const input = await body();
          if (typeof input.id !== 'string') throw new ProjectError('请选择交付运行。');
          const updated = await runs.update(workspace.root, input.id, async run => {
            if (activeAgent(run.sessionId)) throw new ProjectError('请等执行会话停止后再验收。', 409);
            const project = await openProject(workspace.root, abort.signal);
            checkRun(workspace, run);
            return approveRun(project.root, run, input, project);
          });
          return send(res, 200, { run: updated });
        }
        if (action === 'sealTask') {
          const input = await body();
          if (!taskId.test(input.taskId ?? '')) throw new ProjectError('需要有效的 TASK ID。');
          const delivery = await runs.withoutActiveRun(workspace.root, async () => {
            const project = await openProject(workspace.root, abort.signal);
            assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
            return sealTask(project, input, abort.signal);
          });
          return send(res, 200, { delivery });
        }
        if (action === 'handoff' || action === 'saveHandoff') {
          const key = action === 'handoff' ? url.searchParams.get('key') : null;
          if (action === 'handoff') {
            if (!key || key.length > 500) throw new ProjectError('交接标识无效。');
            const saved = await readReceipt(workspace.root, 'handoffs', digest(key));
            const sessionId = workspace.sessionIds.includes(saved?.sessionId) ? saved.sessionId : null;
            if (sessionId) assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, sessionId);
            return send(res, 200, { sessionId });
          }
          const input = await body();
          if (typeof input.key !== 'string' || !input.key || input.key.length > 500 ||
              !workspace.sessionIds.includes(input.sessionId)) throw new ProjectError('请选择本工作区的交接会话。');
          const saved = await runs.withoutActiveRun(workspace.root, () => {
            assertWorkspaceCurrent(ctx.workspaceRegistry, workspace, input.sessionId);
            return recordHandoff(workspace.root, input.key, input.sessionId);
          });
          return send(res, 200, saved);
        }
        if (action === 'deliveryHistory') return send(res, 200, await recentDeliveries(workspace.root));
        if (action === 'delivery') {
          const key = url.searchParams.get('key');
          const manifest = await readReceipt(workspace.root, 'deliveries', key);
          if (!manifest) throw new ProjectError('找不到交付清单。', 404);
          const file = url.searchParams.get('file');
          if (!file) return send(res, 200, manifest);
          const prd = manifest.contract?.approval?.snapshot;
          const artifact = prd?.path === file ? prd : manifest.artifacts.find(row => row.path === file);
          if (!artifact) throw new ProjectError('找不到已交付的成果文件。', 404);
          const bytes = await readSavedArtifact(workspace.root, artifact);
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment',
            'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
          return res.end(bytes);
        }
        if (action === 'runControl') {
          const { id, control, expected } = await body();
          if (!runControls.has(control)) throw new ProjectError('未知的运行控制操作。');
          const updated = await runs.update(workspace.root, id, run => {
            // A detached execution can be stopped locally, never resumed or cancelled elsewhere.
            assertWorkspaceCurrent(ctx.workspaceRegistry, workspace);
            if (control === 'pause' || control === 'resume') checkRun(workspace, run);
            if (control === 'sendFailed' && run.updatedAt !== expected) return;
            const next = runLifecycle(run, control, activeAgent(run.sessionId));
            if (control === 'pause' && next) ctx.agents.get(run.sessionId)?.cancel({ kind: 'user' }, { keepInbox: false });
            if (control === 'resume' && !next) throw new ProjectError('这次交付已经结束。', 409);
            return next;
          });
          return send(res, 200, { run: updated ?? null });
        }
        if (action === 'artifact') {
          const run = (await runs.list(workspace.root)).find(row => row.id === url.searchParams.get('id'));
          const bytes = await readArtifact(workspace.root, run, url.searchParams.get('file'));
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment',
            'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
          return res.end(bytes);
        }
        if (action === 'document') {
          const key = url.searchParams.get('kind');
          if (!['agents', 'prd', 'design', 'tasks'].includes(key)) throw new ProjectError('未知文档类型。');
          const project = await openProject(workspace.root, abort.signal);
          const version = url.searchParams.get('version') ?? undefined;
          const doc = await documentPreview(project, key, version);
          const { baseline, designs } = project.approvals;
          const prd = key === 'prd' && baseline?.version === doc.version ? baseline : null;
          return send(res, 200, { ...doc, baseline: prd,
            designs: key === 'design' && baseline?.approval ? [...designs.values()] : [] });
        }
        const input = fromQuery(url);
        if (!actions.includes(input.action)) throw new ProjectError('未知操作。');
        const result = await run(workspace.root, input, abort.signal);
        const requested = url.searchParams.get('draft') === '1';
        return send(res, 200, requested && input.action !== 'overview' ? { ...result, prompt: draft(input.action, result, input) } : result);
      } catch (error) {
        if (abort.signal.aborted) return;
        if (error instanceof ProjectError) return send(res, error.status, { error: error.message });
        ctx.logger('yansu').warn('工作区检查失败', error);
        return send(res, 500, { error: '工作区操作失败，请检查目录和文件权限后重试。' });
      }
    },
  }), 'yansu: workspace API');
}
