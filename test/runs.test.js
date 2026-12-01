import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRunStore, newRun, readArtifact, reportProgress, runLifecycle, runPrompt } from '../lib/runs.js';

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'yansu-run-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return realpath(root);
}

test('one-click delivery persists real progress and resumes the same session after a pause', async t => {
  const root = await folder(t);
  const store = createRunStore();
  const check = () => {};
  const [started, duplicate] = await Promise.allSettled([
    store.start(root, { mode: 'prd', title: '导出订单', sessionId: 'session-1' }, check),
    store.start(root, { mode: 'quick', title: '另一次交付', sessionId: 'session-2' }, check),
  ]);
  assert.equal(started.status, 'fulfilled');
  assert.equal(duplicate.status, 'rejected');
  const run = started.value;
  assert.match(runPrompt(run, { files: ['需求.md'] }), /需求.md/);
  assert.match(runPrompt(run), /yansu_run_progress/);
  const update = action => store.update(root, run.id, current => runLifecycle(current, action));
  const report = input => store.update(root, run.id, current => reportProgress(root, current, input));
  await update('turn/start');
  await assert.rejects(report({ action: 'verify' }), /编排/);
  await report({ action: 'design', detail: '保留 CSV 格式，并校验日期边界。' });
  await report({ action: 'plan', tasks: [{ title: '实现导出', acceptance: '包含结束日期。' }] });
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
  await report({ action: 'verify' });
  await writeFile(join(root, 'orders.csv'), 'date\n2026-12-01');
  const done = await report({ action: 'finish', detail: '已导出订单。', evidence: '运行边界验证，退出码 0。', files: ['orders.csv'] });
  assert.equal(done.status, 'done');
  assert.equal((await readArtifact(root, done, 'orders.csv')).toString(), 'date\n2026-12-01');
  await writeFile(join(root, 'orders.csv'), 'edited');
  await assert.rejects(readArtifact(root, done, 'orders.csv'), /已变更/);
});

test('quick delivery handles clarification and rejects files outside the worktree', async t => {
  const root = await folder(t);
  const initial = newRun({ mode: 'quick', title: '写一段文本', sessionId: 'quick-session' });
  const running = runLifecycle(initial, 'turn/start');
  const blocked = await reportProgress(root, running, { action: 'block', detail: '需要确认目标语言。' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(runLifecycle(blocked, 'turn/end'), undefined);
  assert.equal(runLifecycle(blocked, 'turn/start').status, 'running');
  const verifying = await reportProgress(root, running, { action: 'verify' });
  const output = { action: 'finish', detail: '文本成果', evidence: '核对了要求。' };
  await assert.rejects(reportProgress(root, verifying, { ...output, files: ['../outside'] }), /相对路径/);
  await symlink('/etc/hosts', join(root, 'outside.txt'));
  await assert.rejects(reportProgress(root, verifying, { ...output, files: ['outside.txt'] }), /实际文件路径/);
  assert.equal((await reportProgress(root, verifying, output)).result.summary, output.detail);
  assert.equal(runLifecycle(runLifecycle(running, 'turn/end'), 'stop').status, 'stopped');
});
