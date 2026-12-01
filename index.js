import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools';
import { checkReview, openProject, overview, preparation, prepareReviewRecord, startTask, taskDiff } from './lib/flow.js';
import { documentPreview, draft, initialization, prdImport } from './lib/handoff.js';
import { createRunStore, readArtifact, reportProgress, runLifecycle, runPrompt } from './lib/runs.js';
import { realpath } from 'node:fs/promises';
import { contains, ProjectError } from './lib/workspace.js';

export const name = 'yansu';
export const inject = ['tools', 'workspaceRegistry', 'workingDirectory', 'webServer', 'connection', 'agents'];
const preparationActions = ['requirements', 'design', 'plan'];
const actions = ['overview', 'initialize', 'importPrd', 'revisePrd', 'rules', ...preparationActions, 'diff', 'start', 'review'];
const taskId = /^TASK-\d+$/;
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
  const developmentSessions = new Set();
  const runs = createRunStore();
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
          await runs.withoutActiveRun(workspace.path, () => {
            const assignment = assignments.get(workspace.id);
            if (assignment && (assignment.session !== session || assignment.taskId !== input.taskId)) {
              throw new ProjectError(`当前工作区正在分派 ${assignment.taskId}，请等待该会话结束后刷新。`, 409);
            }
            assignments.set(workspace.id, { session, taskId: input.taskId });
            developmentSessions.add(JSON.stringify([workspace.id, input.taskId, session.id]));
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
      evidence: { type: 'string', required: true, description: 'Actual command, exit status and result summary, or a log/CI reference' },
      verdict: { type: 'string', enum: ['PASS', 'FAIL'], required: true, description: 'Independent review verdict' },
      openIssues: { type: 'number', required: true, description: 'Count of open P0 and P1 issues' },
      release: { type: 'string', description: 'Release handoff, when applicable' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(input, exec) {
      if (!taskId.test(input.taskId)) throw new ToolArgsError(['需要有效的 TASK ID。']);
      const { workspace, session } = await sessionWorkspace(exec);
      if (developmentSessions.has(JSON.stringify([workspace.id, input.taskId, session.id]))) {
        throw new ToolArgsError(['请在独立审核会话记录测试结果。']);
      }
      try {
        const project = await openProject(workspace.path, exec.signal);
        return JSON.stringify(await prepareReviewRecord(project, input, session.id, exec.signal));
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
      } }, description: 'Implementation tasks in dependency order' },
      evidence: { type: 'string', description: 'Real test command, exit status and outcome or manual verification' },
      files: { type: 'array', items: { type: 'string' }, description: 'Paths of final artifacts, relative to the workspace' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(input, exec) {
      const { workspace, session } = await sessionWorkspace(exec);
      try {
        const updated = await runs.update(workspace.path, input.runId, run => {
          exec.signal?.throwIfAborted();
          if (run.sessionId !== session.id) throw new ProjectError('请在这次交付的执行会话报告进度。', 403);
          return reportProgress(workspace.path, run, input);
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
        const method = action === 'runStart' || action === 'runControl' ? 'POST' : 'GET';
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
          const { mode, title, sessionId, intake, files } = await readInput(req);
          if (typeof sessionId !== 'string' || !workspace.sessionIds.includes(sessionId) || activeAgent(sessionId)) {
            throw new ProjectError('请选择此工作区中的新执行会话。', 409);
          }
          if (typeof intake !== 'string' || intake.length > 8000 || !Array.isArray(files) || files.length > 10 ||
            files.some(file => typeof file !== 'string' || !file || file.length > 255) ||
            (mode === 'quick' ? !intake.trim() || files.length : !intake.trim() && !files.length)) {
            throw new ProjectError('请填写需求或添加 PRD（最多 10 个文件）。');
          }
          const project = await openProject(workspace.path, abort.signal);
          const run = await runs.start(workspace.path, { mode, title, sessionId }, () => {
            abort.signal.throwIfAborted();
            if (assignments.has(workspace.id) || project.active.length) throw new ProjectError('工作区已有开发任务，请先完成现有任务。', 409);
          });
          return send(res, 200, { run, prompt: runPrompt(run, { intake, files }) });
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
          return send(res, 200, await documentPreview(project, key, url.searchParams.get('version') ?? undefined));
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
