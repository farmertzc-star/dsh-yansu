import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { confirmApproval, formalBaseline } from '../lib/approvals.js';
import { commandEvidence, readReceipt, recentDeliveries } from '../lib/delivery.js';
import { openProject } from '../lib/flow.js';
import { approveRun, createRunStore, newRun, readArtifact, reportProgress, runLifecycle, runPrompt } from '../lib/runs.js';

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'yansu-run-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return realpath(root);
}

async function baseline(root) {
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs/PRD.md'), '# PRD\n\n## REQ-001 导出\n\n- 验收标准：包含结束日期。\n');
  const project = await openProject(root);
  assert.throws(() => formalBaseline(project), /确认当前 PRD/);
  await confirmApproval(project, { kind: 'prd', key: project.approvals.baseline.key, actor: '产品负责人' });
  return formalBaseline(await openProject(root));
}

test('one-click delivery binds an approved PRD, resumes and preserves approved files', async t => {
  const root = await folder(t);
  const contract = await baseline(root);
  const store = createRunStore();
  const [started, duplicate] = await Promise.allSettled([
    store.start(root, { mode: 'prd', title: '导出订单', sessionId: 'session-1', baseline: contract }, () => {}),
    store.start(root, { mode: 'quick', title: '另一次交付', sessionId: 'session-2' }, () => {}),
  ]);
  assert.equal(started.status, 'fulfilled');
  assert.equal(duplicate.status, 'rejected');
  const run = started.value;
  assert.match(runPrompt(run), /docs\/PRD\.md/);
  assert.match(runPrompt(run), new RegExp(contract.hash));
  const update = action => store.update(root, run.id, current => runLifecycle(current, action));
  const report = async input => {
    const project = await openProject(root);
    return store.update(root, run.id, current => reportProgress(root, current, input, { project }));
  };
  await update('turn/start');
  await assert.rejects(report({ action: 'verify' }), /编排/);
  await report({ action: 'design', detail: '保留 CSV 格式，并校验日期边界。' });
  await assert.rejects(report({ action: 'plan', tasks: [{ title: '实现导出', acceptance: '包含结束日期。' }] }), /有效需求/);
  await report({ action: 'plan', tasks: [{ title: '实现导出', acceptance: '包含结束日期。', reqs: ['REQ-001'] }] });
  await report({ action: 'startTask', task: 1 });
  const pausing = await store.update(root, run.id, current => runLifecycle(current, 'pause', true));
  assert.equal(pausing.status, 'pausing');
  await assert.rejects(report({ action: 'finishTask', task: 1 }), /不可推进/);
  await update('turn/end');
  const [persisted] = await createRunStore().list(root);
  assert.equal(persisted.status, 'paused');
  assert.equal(persisted.tasks[0].status, 'IN_PROGRESS');
  assert.equal(persisted.sessionId, run.sessionId);
  assert.equal((await update('resume')).status, 'dispatching');
  await assert.rejects(update('resume'), /等待/);
  await update('turn/start');
  await report({ action: 'finishTask', task: 1 });
  await writeFile(join(root, 'orders.csv'), 'date\n2026-12-01');
  await report({ action: 'verify', files: ['orders.csv'] });
  const finish = { action: 'finish', detail: '已导出订单。', evidence: '检查结束日期。', method: 'manual', testResult: 'PASS' };
  await assert.rejects(report(finish), /每条已确认需求/);
  const candidate = await report({ ...finish, checks: [{ req: 'REQ-001', evidence: 'CSV 包含结束日期。' }] });
  assert.equal(candidate.status, 'review');
  assert.equal(candidate.result, null);
  const approved = { actor: 'QA', candidate: candidate.proposal.candidate.digest, verdict: 'PASS', openIssues: 0 };
  const project = await openProject(root);
  await assert.rejects(approveRun(root, candidate, { ...approved, openIssues: 1 }, project), /P0\/P1/);
  const done = await store.update(root, run.id, current => approveRun(root, current, approved, project));
  assert.equal(done.status, 'done');
  const manifest = await readReceipt(root, 'deliveries', done.result.manifest);
  assert.equal(manifest.contract.hash, contract.hash);
  assert.deepEqual(manifest.tasks[0].reqs, ['REQ-001']);
  assert.equal(manifest.evidence.checks[0].req, 'REQ-001');
  assert.equal((await recentDeliveries(root))[0].key, done.result.manifest);
  await writeFile(join(root, 'orders.csv'), 'edited');
  assert.equal((await readArtifact(root, done, 'orders.csv')).toString(), 'date\n2026-12-01');
});

test('a failed real command does not create a deliverable even when the Agent reports PASS', async t => {
  const root = await folder(t);
  const command = 'node --test';
  const running = runLifecycle(newRun({ mode: 'quick', title: '校验', sessionId: 'quick' }), 'turn/start');
  const verify = await reportProgress(root, running, { action: 'verify', commands: [command] }, { seq: 3 });
  const events = [];
  events[3] = { type: 'tool/call', seq: 3, data: { callId: 'actual', name: 'bash', arguments: JSON.stringify({ command }) } };
  events[4] = { type: 'tool/result', seq: 4, data: {
    message: { toolCallId: 'actual', content: [{ type: 'text', text: '测试失败\n[exit code: 1]' }] }, meta: { cwd: root },
  } };
  const session = { id: 'quick', seq: events.length, eventAt: seq => events[seq] };
  const receipt = commandEvidence(session, { command }, verify.verification.since, root);
  assert.equal(receipt.exitCode, 1);
  assert.throws(() => commandEvidence(session, { command }, 4, root), /找不到/);
  const finish = { action: 'finish', detail: '结果', evidence: '模型误报通过', method: 'command', testResult: 'PASS' };
  await assert.rejects(reportProgress(root, verify, finish), /登记/);
  const failed = await reportProgress(root, verify, finish, { commands: [receipt] });
  assert.equal(failed.stage, 'implement');
  assert.match(failed.reason, /退出码 1/);
  assert.equal(failed.proposal, null);

  events[4].data.message.content[0].text = '测试通过';
  const successful = commandEvidence(session, { command }, verify.verification.since, root);
  const proposal = await reportProgress(root, verify, finish, { commands: [successful] });
  assert.equal(proposal.status, 'review');
  await writeFile(join(root, 'new.js'), 'const changed = true;');
  await assert.rejects(approveRun(root, proposal, { actor: 'QA', candidate: proposal.proposal.candidate.digest,
    verdict: 'PASS', openIssues: 0 }, await openProject(root)), /候选文件已变化/);
});

test('quick delivery rejects unsafe artifacts and runs stop when their baselines change', async t => {
  const root = await folder(t);
  const initial = newRun({ mode: 'quick', title: '写一段文本', sessionId: 'quick-session' });
  const running = runLifecycle(initial, 'turn/start');
  const blocked = await reportProgress(root, running, { action: 'block', detail: '需要确认目标语言。' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(runLifecycle(blocked, 'turn/end'), undefined);
  assert.equal(runLifecycle(blocked, 'turn/start').status, 'running');
  await assert.rejects(reportProgress(root, running, { action: 'verify', files: ['../outside'] }), /相对路径/);
  await symlink('/etc/hosts', join(root, 'outside.txt'));
  await assert.rejects(reportProgress(root, running, { action: 'verify', files: ['outside.txt'] }), /实际文件路径/);
  assert.equal(runLifecycle(runLifecycle(running, 'turn/end'), 'stop').status, 'stopped');
  const approved = await baseline(root);
  const formal = runLifecycle(newRun({ mode: 'prd', title: '按基线实现', baseline: approved, sessionId: 'prd' }), 'turn/start');
  await writeFile(join(root, 'docs/PRD.md'), '## REQ-001 最新需求\n\n- 验收标准：权限检查。');
  await assert.rejects(reportProgress(root, formal, { action: 'design', detail: '过期方案' }, { project: await openProject(root) }),
    /PRD 已变化/);
});

test('one-click requires the confirmed design for a high-risk requirement', async t => {
  const root = await folder(t);
  await mkdir(join(root, 'docs'));
  await writeFile(join(root, 'docs/PRD.md'), '## REQ-001 权限\n\n- 风险：需设计确认\n- 验收标准：拒绝未授权用户。\n');
  const designPath = join(root, 'docs/DESIGN.md');
  const design = '## DES-001 权限\n\n- 需求：REQ-001\n- 状态：APPROVED\n';
  await writeFile(designPath, design);
  const before = await openProject(root);
  await confirmApproval(before, { kind: 'prd', key: before.approvals.baseline.key, actor: '产品负责人' });
  const pending = await openProject(root);
  assert.throws(() => formalBaseline(pending), /高风险.*REQ-001/);
  await confirmApproval(pending, { kind: 'design', key: pending.approvals.designs.get('DES-001').key,
    designId: 'DES-001', actor: '技术负责人' });
  const contract = formalBaseline(await openProject(root));
  const running = runLifecycle(newRun({ mode: 'prd', title: '实现权限', baseline: contract, sessionId: 'run' }), 'turn/start');
  await writeFile(designPath, design + '\n直接改了权限设计。');
  await assert.rejects(reportProgress(root, running, { action: 'design', detail: '权限实施' }, { project: await openProject(root) }),
    /高风险需求的已确认设计已变化/);
});

test('a foreground test cannot use a relative, external or symlinked working directory', async t => {
  const root = await folder(t);
  const outside = await folder(t);
  const alias = join(root, 'alias');
  await symlink(outside, alias, 'dir');
  const command = 'node --test';
  const meta = { cwd: root };
  const events = [
    { type: 'tool/call', data: { callId: 'call', name: 'bash', arguments: { command } } },
    { type: 'tool/result', data: { meta, message: { toolCallId: 'call', content: [{ type: 'text', text: 'PASS expected' }] } } },
  ];
  const session = { id: 's', seq: 2, eventAt: i => events[i] };
  assert.equal(commandEvidence(session, { command }, 0, root).exitCode, 0);
  for (meta.cwd of ['.', outside, alias]) {
    assert.throws(() => commandEvidence(session, { command }, 0, root), /工作目录|找不到/);
  }
});
