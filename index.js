import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools';
import { checkReview, openProject, overview, preparation, prepareReviewRecord, sealTask, startTask, taskDiff } from './lib/flow.js';
import { documentPreview, draft, initialization, prdImport } from './lib/handoff.js';
import { approveRun, createRunStore, readArtifact, reportProgress, runLifecycle, runPrompt } from './lib/runs.js';
import { realpath } from 'node:fs/promises';
import { contains, digest, ProjectError } from './lib/workspace.js';
import { confirmApproval, formalBaseline } from './lib/approvals.js';
import { commandEvidence, readReceipt, readSavedArtifact, recentDeliveries, recordHandoff, recordReceipt } from './lib/delivery.js';

export const name = 'yansu';
export const inject = ['tools', 'workspaceRegistry', 'workingDirectory', 'webServer', 'connection', 'agents'];
const preparationActions = ['requirements', 'design', 'plan'];
const actions = ['overview', 'initialize', 'importPrd', 'revisePrd', 'rules', ...preparationActions, 'diff', 'start', 'review'];
const taskId = /^TASK-\d+$/;
const writes = new Set(['runStart', 'runControl', 'runApprove', 'confirmApproval', 'sealTask', 'saveHandoff']);
const runControls = new Set(['pause', 'resume', 'stop', 'sendFailed']);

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

async function readInput(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new ProjectError('请使用 JSON 提交运行请求。', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 128 * 1024) throw new ProjectError('运行请求过大。', 413);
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
  const developmentKey = (task, session) => digest([task, session]);
  const activeAgent = id => ctx.agents.get(id)?.status === 'running';
  async function sessionWorkspace(exec) {
    if (!exec.agent) throw new ToolContextUnavailableError('研序需要当前工作区会话。');
    const session = exec.agent.session;
    const cwd = await realpath(ctx.workingDirectory.get(session));
    const matches = ctx.workspaceRegistry.list().filter(item => contains(item.path, cwd));
    const workspace = matches.find(item => item.sessionIds.includes(session.id)) ?? matches.sort((a, b) => b.path.length - a.path.length)[0];
    if (!workspace) throw new ToolArgsError(['当前目录未注册为 DSH 工作区。']);
    return { workspace, session };
  }
  function release(session) {
    for (const [workspace, assignment] of assignments) {
      if (assignment.session === session) assignments.delete(workspace);
    }
  }
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end') release(session);
    if (!['turn/start', 'turn/end'].includes(event.type)) return;
    const workspace = ctx.workspaceRegistry.list().find(item => item.sessionIds.includes(session.id));
    if (!workspace) return;
    runs.session(workspace.path, session.id, run => {
      if (event.type === 'turn/start' && ['pausing', 'paused', 'stopped'].includes(run.status)) {
        ctx.agents.get(session.id)?.cancel({ kind: 'user' }, { keepInbox: false });
      }
      return runLifecycle(run, event.type);
    }).catch(error => ctx.logger('yansu').warn('更新交付运行失败', error));
  });
  ctx.on('session/disposed', release);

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
        const result = await run(workspace.path, input, exec.signal);
        if (input.action === 'start' && input.expected && result.ready) {
          await runs.withoutActiveRun(workspace.path, async () => {
            const assignment = assignments.get(workspace.id);
            if (assignment && (assignment.session !== session || assignment.taskId !== input.taskId)) {
              throw new ProjectError(`当前工作区正在分派 ${assignment.taskId}，请等待该会话结束后刷新。`, 409);
            }
            assignments.set(workspace.id, { session, taskId: input.taskId });
            await recordReceipt(workspace.path, 'development', developmentKey(input.taskId, session.id), {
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
      if (await readReceipt(workspace.path, 'development', developmentKey(input.taskId, session.id))) {
        throw new ToolArgsError(['请在独立审核会话记录测试结果。']);
      }
      try {
        const project = await openProject(workspace.path, exec.signal);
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
        const updated = await runs.update(workspace.path, input.runId, async run => {
          exec.signal?.throwIfAborted();
          if (run.sessionId !== session.id) throw new ProjectError('请在这次交付的执行会话报告进度。', 403);
          const project = await openProject(workspace.path, exec.signal);
          const commands = input.action === 'finish' && input.method === 'command' && run.verification
            ? (run.verification.commands ?? []).map(command => commandEvidence(session, { command }, run.verification.since, project.root)) : [];
          return reportProgress(workspace.path, run, input, { project, commands, seq: session.seq });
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
    async handler(req, res) {
      const status = ctx.connection.requestRejection(req);
      if (status !== undefined) return send(res, status, { error: '请在 DeepSeek Harness 中打开研序。' });
      const url = new URL(req.url, 'http://local');
      const action = url.searchParams.get('action');
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      try {
        const method = writes.has(action) ? 'POST' : 'GET';
        if (req.method !== method) return send(res, 405, { error: '此操作不支持该请求方式。' });
        if (action === 'workspaces') {
          return send(res, 200, ctx.workspaceRegistry.list().map(({ id, title, sessionIds }) => ({ id, title, sessionIds })));
        }
        const workspace = ctx.workspaceRegistry.get(url.searchParams.get('workspace'));
        if (!workspace) throw new ProjectError('请先选择已注册的 DSH 工作区。', 404);
        if (action === 'runs') {
          const saved = await runs.list(workspace.path);
          const current = saved.find(run => ['running', 'pausing', 'dispatching'].includes(run.status));
          if (current && !activeAgent(current.sessionId)) {
            const recovered = await runs.update(workspace.path, current.id, run => runLifecycle(run, 'recover', activeAgent(run.sessionId)));
            if (recovered) return send(res, 200, [recovered, ...saved.filter(run => run.id !== recovered.id)]);
          }
          return send(res, 200, saved);
        }
        if (action === 'runStart') {
          const { mode, title, sessionId, intake, baselineKey } = await readInput(req);
          if (typeof sessionId !== 'string' || !workspace.sessionIds.includes(sessionId) || activeAgent(sessionId)) {
            throw new ProjectError('请选择此工作区中的新执行会话。', 409);
          }
          if (typeof intake !== 'string' || intake.length > 8000 || mode === 'quick' && !intake.trim()) {
            throw new ProjectError('请填写明确的实现目标和验收条件。');
          }
          const project = await openProject(workspace.path, abort.signal);
          const baseline = mode === 'prd' ? formalBaseline(project) : null;
          if (baseline && (baseline.key !== baselineKey || intake.trim())) {
            throw new ProjectError('请刷新并确认当前 PRD。补充需求需先更新基线。', 409);
          }
          const run = await runs.start(workspace.path, { mode, title, sessionId, baseline }, () => {
            abort.signal.throwIfAborted();
            if (assignments.has(workspace.id) || project.active.length) throw new ProjectError('工作区已有开发任务，请先完成现有任务。', 409);
          });
          return send(res, 200, { run, prompt: runPrompt(run, { intake }) });
        }
        if (action === 'confirmApproval') {
          const input = await readInput(req);
          const approval = await runs.withoutActiveRun(workspace.path, async () => {
            const project = await openProject(workspace.path, abort.signal);
            return confirmApproval(project, input);
          });
          return send(res, 200, { approval });
        }
        if (action === 'runApprove') {
          const input = await readInput(req);
          if (typeof input.id !== 'string') throw new ProjectError('请选择交付运行。');
          const updated = await runs.update(workspace.path, input.id, async run => {
            if (activeAgent(run.sessionId)) throw new ProjectError('请等执行会话停止后再验收。', 409);
            const project = await openProject(workspace.path, abort.signal);
            return approveRun(project.root, run, input, project);
          });
          return send(res, 200, { run: updated });
        }
        if (action === 'sealTask') {
          const input = await readInput(req);
          if (!taskId.test(input.taskId ?? '')) throw new ProjectError('需要有效的 TASK ID。');
          const delivery = await runs.withoutActiveRun(workspace.path, async () => {
            const project = await openProject(workspace.path, abort.signal);
            return sealTask(project, input, abort.signal);
          });
          return send(res, 200, { delivery });
        }
        if (action === 'handoff' || action === 'saveHandoff') {
          const key = action === 'handoff' ? url.searchParams.get('key') : null;
          if (action === 'handoff') {
            if (!key || key.length > 500) throw new ProjectError('交接标识无效。');
            const saved = await readReceipt(workspace.path, 'handoffs', digest(key));
            return send(res, 200, { sessionId: workspace.sessionIds.includes(saved?.sessionId) ? saved.sessionId : null });
          }
          const input = await readInput(req);
          if (typeof input.key !== 'string' || !input.key || input.key.length > 500 ||
              !workspace.sessionIds.includes(input.sessionId)) throw new ProjectError('请选择本工作区的交接会话。');
          const saved = await runs.withoutActiveRun(workspace.path, () => recordHandoff(workspace.path, input.key, input.sessionId));
          return send(res, 200, saved);
        }
        if (action === 'deliveryHistory') return send(res, 200, await recentDeliveries(workspace.path));
        if (action === 'delivery') {
          const key = url.searchParams.get('key');
          const manifest = await readReceipt(workspace.path, 'deliveries', key);
          if (!manifest) throw new ProjectError('找不到交付清单。', 404);
          const file = url.searchParams.get('file');
          if (!file) return send(res, 200, manifest);
          const prd = manifest.contract?.approval?.snapshot;
          const artifact = prd?.path === file ? prd : manifest.artifacts.find(row => row.path === file);
          if (!artifact) throw new ProjectError('找不到已交付的成果文件。', 404);
          const bytes = await readSavedArtifact(workspace.path, artifact);
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment',
            'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
          return res.end(bytes);
        }
        if (action === 'runControl') {
          const { id, control, expected } = await readInput(req);
          if (!runControls.has(control)) throw new ProjectError('未知的运行控制操作。');
          const updated = await runs.update(workspace.path, id, run => {
            if (control === 'sendFailed' && run.updatedAt !== expected) return;
            const next = runLifecycle(run, control, activeAgent(run.sessionId));
            if (control === 'pause' && next) ctx.agents.get(run.sessionId)?.cancel({ kind: 'user' }, { keepInbox: false });
            if (control === 'resume' && !next) throw new ProjectError('这次交付已经结束。', 409);
            return next;
          });
          return send(res, 200, { run: updated ?? null });
        }
        if (action === 'artifact') {
          const run = (await runs.list(workspace.path)).find(row => row.id === url.searchParams.get('id'));
          const bytes = await readArtifact(workspace.path, run, url.searchParams.get('file'));
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment',
            'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
          return res.end(bytes);
        }
        if (action === 'document') {
          const key = url.searchParams.get('kind');
          if (!['agents', 'prd', 'design', 'tasks'].includes(key)) throw new ProjectError('未知文档类型。');
          const project = await openProject(workspace.path, abort.signal);
          const version = url.searchParams.get('version') ?? undefined;
          const doc = await documentPreview(project, key, version);
          const { baseline, designs } = project.approvals;
          const prd = key === 'prd' && baseline?.version === doc.version ? baseline : null;
          return send(res, 200, { ...doc, baseline: prd,
            designs: key === 'design' && baseline?.approval ? [...designs.values()] : [] });
        }
        const input = fromQuery(url);
        if (!actions.includes(input.action)) throw new ProjectError('未知操作。');
        const result = await run(workspace.path, input, abort.signal);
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
