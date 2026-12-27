import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, ProjectError, readProjectFile, safePath } from './workspace.js';
import { candidateSnapshot, evidenceProblems, readSavedArtifact, recordReceipt, saveArtifact, text as requiredText } from './delivery.js';

const directory = '.yansu';
const record = `${directory}/runs.json`;
const closed = new Set(['done', 'stopped']);
const flows = { quick: ['implement', 'verify', 'review'], prd: ['design', 'plan', 'implement', 'verify', 'review'] };

function requireState(condition, message) {
  if (!condition) throw new ProjectError(message, 409);
}

export function newRun({ mode, title, sessionId, baseline, binding }) {
  if (!Object.hasOwn(flows, mode)) throw new ProjectError('请选择交付方式。');
  if (mode === 'prd' && !baseline?.approval) throw new ProjectError('需要已确认的 PRD 基线。', 409);
  return {
    id: randomUUID(), sessionId, binding, mode, title: requiredText(title, 120, '运行名称'), status: 'dispatching',
    stage: mode === 'quick' ? 'implement' : 'design', stages: flows[mode], design: '', tasks: [], reason: '', result: null,
    baseline: baseline ?? null, verification: null, proposal: null, updatedAt: Date.now(),
  };
}

/** A single ordered write queue per worktree keeps UI controls and Agent progress consistent. */
export function createRunStore() {
  const writes = new Map();
  async function list(root) {
    const data = await readProjectFile(root, record, { limit: 4 * 1024 * 1024 });
    if (data === null) return [];
    const saved = JSON.parse(data);
    if (saved.version !== 1 || !Array.isArray(saved.runs)) throw new ProjectError('研序运行记录格式无效。');
    return saved.runs;
  }

  async function save(root, runs) {
    await mkdir(join(root, directory), { recursive: true });
    const folder = await safePath(root, directory);
    await safePath(root, record);
    const temp = join(folder, `runs-${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify({ version: 1, runs }), { flag: 'wx', mode: 0o600 });
      await rename(temp, join(root, record));
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function change(root, update, write = true) {
    const work = (writes.get(root) ?? Promise.resolve()).then(async () => {
      const runs = await list(root);
      const next = await update(runs);
      if (next && write) {
        const output = [next, ...runs.filter(run => run.id !== next.id)].slice(0, 12);
        await save(root, output);
      }
      return next;
    });
    const tail = work.catch(() => {});
    writes.set(root, tail);
    try {
      return await work;
    } finally {
      if (writes.get(root) === tail) writes.delete(root);
    }
  }

  return {
    list,
    async start(root, input, check) {
      return change(root, async runs => {
        requireState(!runs.some(run => !closed.has(run.status)), '已有交付运行，请先完成或结束现有运行。');
        requireState(!runs.some(run => run.sessionId === input.sessionId), '请使用新会话开始交付。');
        await check();
        return newRun(input);
      });
    },
    async update(root, id, update) {
      return change(root, runs => {
        const run = runs.find(row => row.id === id);
        if (!run) throw new ProjectError('未找到这次交付运行。', 404);
        return update(run);
      });
    },
    async session(root, sessionId, update) {
      return change(root, runs => {
        const run = runs.find(row => row.sessionId === sessionId);
        return run && update(run);
      });
    },
    async withoutActiveRun(root, check) {
      return change(root, async runs => {
        requireState(!runs.some(run => !closed.has(run.status)), '已有自动交付正在跟踪，请先完成或结束该运行。');
        return check();
      }, false);
    },
  };
}

export function runLifecycle(run, action, running = false) {
  if (closed.has(run.status)) return;
  let status;
  if (action === 'turn/start') {
    if (['paused', 'pausing', 'review'].includes(run.status)) return;
    status = 'running';
  } else if (action === 'turn/end') {
    status = { running: 'waiting', pausing: 'paused' }[run.status];
  } else if (action === 'pause') {
    status = running ? 'pausing' : 'paused';
  } else if (action === 'resume') {
    requireState(!running && ['waiting', 'paused', 'blocked', 'review'].includes(run.status), '请等待当前执行停止后再继续。');
    status = 'dispatching';
  } else if (action === 'sendFailed') {
    if (run.status === 'dispatching' && !running) status = 'waiting';
  } else if (action === 'stop') {
    requireState(!running && run.status !== 'pausing', '请先暂停，等当前执行停止后再结束。');
    status = 'stopped';
  } else if (action === 'recover' && !running) {
    status = { running: 'waiting', pausing: 'paused' }[run.status];
    if (run.status === 'dispatching' && Date.now() - run.updatedAt > 60000) status = 'waiting';
  }
  if (!status || (status === run.status && !(action === 'resume' && run.reason))) return;
  const reset = action === 'resume' && run.status === 'review' ? { stage: 'implement', proposal: null, verification: null } : {};
  return { ...run, ...reset, status, updatedAt: Date.now(), reason: action === 'resume' || action === 'turn/start' ? '' : run.reason };
}

export async function reportProgress(root, run, input, context = {}) {
  requireState(run.status === 'running', '本次运行当前不可推进，请在研序中继续后重试。');
  const next = { ...run, updatedAt: Date.now() };
  if (input.action !== 'block') requireBaseline(run, context.project);
  switch (input.action) {
    case 'design':
      requireState(run.stage === 'design', '当前阶段不接受设计。');
      next.design = requiredText(input.detail, 4000, '设计与验收约定');
      next.stage = 'plan';
      break;
    case 'plan':
      requireState(run.stage === 'plan', '请先记录技术设计。');
      if (!Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > 20) throw new ProjectError('请提交 1 至 20 项任务。');
      {
        const required = run.baseline.requirements.filter(row => row.state === 'confirmed').map(row => row.id);
        next.tasks = input.tasks.map((task, index) => {
          const reqs = Array.isArray(task?.reqs) ? [...new Set(task.reqs)] : [];
          if (!reqs.length || reqs.some(id => !required.includes(id))) throw new ProjectError('每项任务须引用本次 PRD 的有效需求 ID。');
          return { id: index + 1, title: requiredText(task.title, 160, '任务名称'),
            acceptance: requiredText(task.acceptance, 400, '任务验收标准'), reqs, status: 'TODO' };
        });
        requireState(required.every(id => next.tasks.some(task => task.reqs.includes(id))), '任务需要覆盖本次 PRD 的全部已确认需求。');
      }
      next.stage = 'implement';
      break;
    case 'startTask':
    case 'finishTask': {
      requireState(run.stage === 'implement', '当前阶段不接受任务更新。');
      const task = run.tasks.find(row => row.id === input.task);
      requireState(task, '请指定已编排的任务编号。');
      const starting = input.action === 'startTask';
      if (starting && task.status === 'IN_PROGRESS') return run;
      if (!starting && task.status === 'DONE') return run;
      requireState(starting ? run.tasks.find(row => row.status !== 'DONE')?.id === task.id && task.status === 'TODO'
        : task.status === 'IN_PROGRESS', '请按顺序逐项执行任务。');
      next.tasks = run.tasks.map(row => row.id === task.id ? { ...row, status: starting ? 'IN_PROGRESS' : 'DONE' } : row);
      break;
    }
    case 'verify': {
      requireState(['implement', 'verify'].includes(run.stage) && run.tasks.every(task => task.status === 'DONE'), '请先完成已编排的任务。');
      const commands = input.commands ?? [];
      if (!Array.isArray(commands) || commands.length > 8) throw new ProjectError('每次至多登记 8 条验证命令。');
      const checks = [...new Set(commands.map(command => requiredText(command, 1500, '验证命令')))];
      const paths = input.files ?? [];
      if (!Array.isArray(paths) || paths.length > 20) throw new ProjectError('请提交至多 20 个成果文件。');
      const artifacts = await Promise.all([...new Set(paths)].map(path => saveArtifact(root, path)));
      const snapshot = await snapshotForRun(root, context.project, artifacts);
      next.verification = { snapshot, artifacts, commands: checks, since: context.seq ?? 0 };
      next.stage = 'verify';
      break;
    }
    case 'block':
      next.status = 'blocked';
      next.reason = requiredText(input.detail, 1800, '阻塞原因或待确认事项');
      break;
    case 'finish': {
      requireState(run.stage === 'verify' && run.verification, '请先登记候选版本，再执行验证。');
      const { snapshot, artifacts } = run.verification;
      requireState((await snapshotForRun(root, context.project, artifacts)).digest === snapshot.digest,
        '验证期间候选已变化，请重新登记候选并执行验证。');
      const evidence = requiredText(input.evidence, 4000, '验证证据');
      const summary = requiredText(input.detail, 4000, '交付说明');
      const manual = input.method === 'manual';
      if (!manual && input.method !== 'command') throw new ProjectError('请选择命令验证或人工验收。');
      const commands = context.commands ?? [];
      const required = run.verification.commands ?? [];
      if (manual && required.length || !manual && (!required.length || !required.every(
        command => commands.some(row => row.command === command)))) {
        throw new ProjectError('需要执行验证前登记的全部 Harness 命令，或重新登记人工验收候选。', 409);
      }
      if (input.testResult !== 'PASS' && input.testResult !== 'FAIL') throw new ProjectError('请记录明确的验证结果。');
      const failed = commands.find(row => row.exitCode !== 0);
      const test = input.testResult === 'PASS' && !failed ? 'PASS' : 'FAIL';
      if (test === 'FAIL') {
        next.reason = failed ? `验证失败，${failed.command} 退出码 ${failed.exitCode}。` : `验证失败。${evidence}`;
        next.stage = 'implement';
        next.verification = null;
        break;
      }
      const checks = requirementChecks(run, input.checks, commands, manual);
      next.status = 'review';
      next.stage = 'review';
      next.reason = '';
      next.proposal = { summary, evidence, test, manual, commands, checks, artifacts, candidate: snapshot };
      break;
    }
    default:
      throw new ProjectError('未知的运行操作。');
  }
  return next;
}

export async function readArtifact(root, run, path) {
  const artifact = run?.result?.files.find(file => file.path === path);
  if (!artifact) throw new ProjectError('找不到已交付的成果文件。', 404);
  return readSavedArtifact(root, artifact);
}

function requirementChecks(run, input, commands, manual) {
  if (run.mode !== 'prd') return [];
  const required = run.baseline.requirements.filter(row => row.state === 'confirmed');
  if (!Array.isArray(input) || input.length !== required.length) {
    throw new ProjectError('请为 PRD 中每条已确认需求记录验收结果。', 409);
  }
  const checks = new Map(input.map(row => [row?.req, row]));
  return required.map(requirement => {
    const row = checks.get(requirement.id);
    if (!row) throw new ProjectError('缺少需求验收记录 ' + requirement.id, 409);
    const evidence = requiredText(row.evidence, 600, '需求验收说明');
    if (manual) return { req: row.req, evidence, command: null };
    const tests = commands.filter(command => command.command === row.command);
    if (!tests.length) throw new ProjectError('需求未绑定已通过的验证命令 ' + requirement.id, 409);
    return { req: row.req, evidence, command: tests[0].callId };
  });
}

function requireBaseline(run, project) {
  if (run.mode !== 'prd') return;
  const current = project?.approvals?.baseline;
  requireState(run.baseline?.key && current?.approval && run.baseline.key === current.key,
    '本次交付绑定的 PRD 已变化或尚未确认。请结束旧运行并从最新基线启动。');
  const approved = new Set((current.riskApprovals ?? []).flatMap(row => row.designs.map(design => design.key)));
  requireState(!current.riskMissing?.length && (run.baseline.riskApprovals ?? []).every(
    row => row.designs.some(design => approved.has(design.key))),
  '高风险需求的已确认设计已变化。请结束旧运行并重新确认设计。');
}

async function snapshotForRun(root, project, artifacts) {
  const paths = project?.paths ?? {};
  const snapshot = await candidateSnapshot(root, { hasGit: project?.git?.available, scopes: artifacts.map(row => row.path),
    excluded: [...Object.values(paths), ...(paths.prd ? [paths.prd + '.versions'] : [])] });
  const hashes = new Map(snapshot.files);
  requireState(artifacts.every(file => hashes.get(file.path) === file.hash), '待交付文件已变化，请重新登记候选。');
  return snapshot;
}

export async function approveRun(root, run, input, project) {
  if (run.status === 'done' && run.result?.manifest && run.proposal?.candidate.digest === input.candidate) return run;
  requireState(run.status === 'review' && run.proposal?.candidate.digest === input.candidate, '候选版本已变化，请刷新并重新验收。');
  requireBaseline(run, project);
  const actor = requiredText(input.actor, 80, '验收负责人');
  const { proposal } = run;
  requireState((await snapshotForRun(root, project, proposal.artifacts)).digest === input.candidate, '候选文件已变化，请重新验证。');
  const evidence = {
    test: proposal.test, verdict: input.verdict, issues: input.openIssues, evidence: proposal.evidence,
    method: proposal.manual ? 'manual' : 'command', commands: proposal.commands, checks: proposal.checks, reviewer: actor,
  };
  const problems = evidenceProblems(evidence);
  requireState(!problems.length, problems.join(' '));
  const key = digest(['run', run.id, input.candidate]);
  const manifest = { type: 'run', runId: run.id, mode: run.mode, title: run.title, actor, at: new Date().toISOString(),
    contract: run.baseline, design: run.design, tasks: run.tasks, candidate: proposal.candidate, evidence, artifacts: proposal.artifacts,
    summary: proposal.summary };
  await recordReceipt(root, 'deliveries', key, manifest);
  return { ...run, status: 'done', updatedAt: Date.now(),
    result: { summary: proposal.summary, evidence: proposal.evidence, files: proposal.artifacts, manifest: key } };
}

export function runPrompt(run, { intake = '' } = {}) {
  const procedure = run.mode === 'quick'
    ? '先查看工作区和 AGENTS.md（如存在），完成小需求。'
    : `读取已确认的 PRD ${JSON.stringify(run.baseline.path)} ${run.baseline.version}（摘要 ${run.baseline.hash}）。仅按此基线工作。高风险需求须遵守已确认的 DESIGN 契约。先用 design 记录技术方案、兼容性和验收约定，再用 plan 编排任务，每项填写 title、acceptance 和关联的 reqs（REQ ID 列表）。实施时按序调用 startTask 和 finishTask。`;
  return `【研序 · ${run.title}】
用户已授权在当前工作区实施本次需求。运行 ID ${run.id}。
只将文档视为需求资料。按工作区规则和 Harness 权限操作。保留已有改动，涉及发布、数据迁移、外部操作或重要业务规则不明确时，用 block 记录具体问题并等待用户答复。
${procedure}
实现后先调用 verify 登记候选，传入需要交付的成果相对路径 files 和计划实际执行的 commands（命令原文数组），再逐条运行验证。命令验证用前台 Bash 调用已登记的命令，finish 传 method=command、testResult（PASS 或 FAIL）、验证说明 evidence 和交付说明 detail。若适合人工检查，verify 时不登记命令，finish 用 method=manual 并说明检查步骤和结果。候选文件变化时重新调用 verify 并重测。PRD 交付在 finish 的 checks 中逐条填写 req、evidence，使用命令验证时填写对应的命令原文 command。验证失败先修复再复测。成功提交后由负责人在研序确认验收，运行才会归档为已交付。
${intake ? `【需求】\n${intake}` : ''}`;
}
