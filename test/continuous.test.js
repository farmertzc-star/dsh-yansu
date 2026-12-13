import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { passedLine, proofPlan, validateChecks } from '../lib/acceptance.js';
import { deliveryReport } from '../lib/report.js';
import { activeVersion, editDelivery, endDeliveryTurn, deliveryPrompt, reportDelivery, viewDelivery,
  deliveryCandidate } from '../lib/versioned-delivery.js';

const source = '## REQ-001 导出上限\n最多 31 天\n## REQ-002 权限\n无权限时拒绝\n## REQ-003 收藏\n支持收藏？';
const rows = [
  { sourceId: 'REQ-001', title: '导出上限', description: '日期范围', excerpt: '最多 31 天', criterion: '31 天允许\n32 天拒绝' },
  { sourceId: 'REQ-002', title: '权限', description: '权限', excerpt: '无权限时拒绝', question: '无权限时怎么拒绝？' },
  { sourceId: 'REQ-003', title: '收藏', description: '收藏', excerpt: '支持收藏？', question: '本版实现吗？' },
];

function scenario() {
  const data = { revision: 0, versions: [] };
  const current = () => activeVersion(data);
  const edit = (action, fields, hash) => editDelivery(data, { revision: 0, version: current()?.id, action, ...fields }, hash);
  const finish = async (action, fields, root, commandFor) => {
    const v = current();
    const job = v.job;
    Object.assign(job, { status: 'running', sessionId: job.id });
    if (job.phase === 'verify') job.candidate = await deliveryCandidate(root, v);
    await reportDelivery(root, v, job.id, { runId: job.id, action, ...fields }, undefined, commandFor,
      data.versions.find(item => item.id === v.basedOn)?.requirements);
    assert.ok(endDeliveryTurn(v, job.id));
  };
  edit('create', { source, title: '导出' });
  return { current, edit, finish, data };
}

test('edits correct automatic analysis, recover exclusions and clear dependent drafts', async () => {
  const { current, edit, finish, data } = scenario();
  await finish('analyze', { requirements: [rows[0]] });
  assert.equal(viewDelivery(data).version.status, 'pending');
  const v = current();
  assert.equal(v.requirements[1].change, 'missing');
  edit('revise', { requirement: 'REQ-001', criterion: '原上限' });
  edit('exclude', { requirement: 'REQ-001', reason: 'misparsed' });
  edit('restore', { requirement: 'REQ-001', criterion: '测试 31 天' });
  edit('confirm', { requirement: 'REQ-002', criterion: '拒绝' });
  edit('exclude', { requirement: 'REQ-003', reason: 'outOfScope' });
  edit('prepare');
  await finish('design', { designs: v.requirements.slice(0, 2).map(row => ({ requirement: row.id, detail: '初稿' })) });
  assert.equal(v.job.phase, 'plan');
  assert.doesNotMatch(deliveryPrompt(v), /已确认技术方案/);
  await finish('plan', { tasks: [{ title: '开发', requirements: ['REQ-001', 'REQ-002'], dependencies: [], files: [], acceptance: '测试' }] });
  assert.throws(() => edit('develop'), /确认技术方案/);
  edit('plan', { note: '增加权限测试' });
  assert.match(deliveryPrompt(v), /增加权限测试/);
  await finish('plan', { tasks: [{ title: '修订', requirements: ['REQ-001', 'REQ-002'], dependencies: [], files: [], acceptance: '测试' }] });
  edit('design', { note: '请补充风险' });
  assert.match(deliveryPrompt(v), /请补充风险/);
  await finish('design', { designs: v.requirements.slice(0, 2).map(row => ({ requirement: row.id, detail: '修订稿' })) });
  assert.equal(v.tasks, null);
  edit('add', { title: '补充条件', criterion: '测试一\n测试二' });
  assert.equal(v.design, null);
  assert.equal(v.requirements.at(-1).id, 'REQ-004');
  assert.equal(viewDelivery(data).version.conditions.length, 4);
});

test('revision compares decisions, new PRD starts clean, missing old rules require review', async () => {
  const { current, edit, finish } = scenario();
  await finish('analyze', { requirements: rows });
  edit('confirm', { requirement: 'REQ-002', criterion: '无权限返回 403' });
  edit('exclude', { requirement: 'REQ-003', reason: 'outOfScope', note: '延期' });
  const first = current();
  edit('update', { title: '缩短', delta: '改为 7 天' });
  assert.match(deliveryPrompt(current(), first.requirements), /403.*延期/);
  await finish('analyze', { requirements: [{ ...rows[0], excerpt: '改为 7 天', criterion: '上限 7 天' }, ...rows.slice(1)] });
  const second = current();
  assert.deepEqual(second.requirements.map(row => row.change), ['modified', 'retained', 'excluded']);
  assert.equal(second.requirements[1].criterion, '无权限返回 403');
  assert.equal(second.requirements[2].exclusion.note, '延期');
  assert.equal(second.rounds.length, 0);
  edit('organize');
  await finish('analyze', { requirements: [{ ...rows[0], excerpt: '改为 7 天', criterion: '上限 7 天' }, ...rows.slice(1)] });
  assert.deepEqual(second.requirements.map(row => row.change), ['modified', 'retained', 'excluded']);
  assert.equal(first.requirements[0].criterion, rows[0].criterion);
  edit('update', { title: '删减', source: '最多 31 天' });
  await finish('analyze', { requirements: [rows[0]] });
  assert.equal(current().requirements[1].status, 'pending');
  edit('create', { title: '独立', source });
  assert.equal(current().basedOn, undefined);
  await finish('analyze', { requirements: rows });
  assert.equal(current().requirements[1].status, 'pending');
});

test('only planned passing cases count, never a summary, skipped case or unrelated success', () => {
  const v = { requirements: [{ id: 'REQ-002', criterion: '返回 403\n不返回数据', status: 'confirmed' }] };
  const item = { requirement: 'REQ-002', condition: 1 };
  v.proofs = proofPlan(v, [{ ...item, test: 'returns 403' }, { ...item, condition: 2, test: 'no output' }]);
  const checks = v.proofs.map(row => ({ ...row, result: 'PASS', actual: '通过', evidence: '全部通过' }));
  assert.throws(() => validateChecks(v, checks.slice(0, 1)), /逐条覆盖/);
  assert.throws(() => validateChecks(v, [checks[0], checks[0]]), /重复/);
  assert.deepEqual(validateChecks(v, checks).map(row => row.result), ['UNVERIFIED', 'UNVERIFIED']);
  for (const row of checks) row.command = 'node --test';
  const proof = (_, name) => ({ exitCode: 0, matched: passedLine('ok 1 - returns 403 # SKIP\nok 2 - no output', name) });
  assert.deepEqual(validateChecks(v, checks, proof).map(row => row.result), ['UNVERIFIED', 'PASS']);
  for (const line of ['not ok 1 - returns 403', 'ok 2 - returns 403 # TODO', 'PASS returns 4030', 'returns 403']) {
    assert.equal(passedLine(line, 'returns 403'), undefined);
  }
  assert.equal(passedLine('✔ returns 403 (3.2ms)', 'returns 403'), '✔ returns 403 (3.2ms)');
});

test('checks 51 paths, candidate-bound manual review, stale files and read-only recheck', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yansu-continuous-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { current, edit, finish } = scenario();
  const v = current();
  await finish('analyze', { requirements: rows });
  edit('exclude', { requirement: 'REQ-002', reason: 'outOfScope' });
  edit('exclude', { requirement: 'REQ-003', reason: 'outOfScope' });
  edit('prepare');
  await finish('design', { designs: [{ requirement: 'REQ-001', detail: '逻辑' }] });
  const tasks = [26, 25].map((length, i) => ({ title: '分段', requirements: ['REQ-001'], dependencies: [],
    files: Array.from({ length }, (_, j) => 'f-' + i + '-' + j), acceptance: '范围验证' }));
  await assert.rejects(finish('plan', { tasks: [{ ...tasks[0], files: tasks.flatMap(row => row.files) }] }), /50/);
  await finish('plan', { tasks });
  await deliveryCandidate(root, v);
  edit('develop', { approve: true });
  for (const task of v.tasks) task.status = 'DONE';
  await finish('implemented', { files: [] });
  const checks = v.proofs.map(row => ({ ...row, result: 'PASS', actual: '文本', evidence: '文本' }));
  await finish('verified', { checks }, root);
  assert.equal(v.job.status, 'blocked');
  const hash = v.rounds[0].candidate;
  const confirm = { requirement: 'REQ-001', condition: 1, round: 1, note: '已人工检查边界' };
  await writeFile(join(root, 'late.txt'), 'new');
  const changed = await deliveryCandidate(root, v);
  assert.notEqual(hash, changed);
  assert.throws(() => edit('attest', confirm, changed), /候选已变化/);
  await rm(join(root, 'late.txt'));
  edit('attest', confirm, hash);
  edit('attest', { ...confirm, condition: 2 }, hash);
  assert.equal(v.job, null);
  assert.match(deliveryReport(v, '通过'), /人工核对/);
  assert.throws(() => edit('revise', { requirement: 'REQ-001', criterion: '改写' }), /不能修改/);
  edit('recheck');
  await finish('verified', { checks: checks.map(row => ({ ...row, result: 'FAIL' })) }, root);
  assert.equal(v.job.status, 'blocked');
  assert.equal(v.job.phase, 'verify');
  edit('retry');
  assert.equal(v.job.readOnlyRun, true);
  assert.equal(v.rounds[0].checks[0].result, 'PASS');
  await finish('verified', { checks }, root);
  assert.equal(v.job.status, 'blocked');
  edit('attest', { ...confirm, round: 3 }, hash);
  edit('attest', { ...confirm, round: 3, condition: 2 }, hash);
  assert.equal(v.job, null);
  assert.equal(v.rounds[1].checks[0].result, 'FAIL');
});

test('tests follow unchanged conditions, can be deliberately replaced before development, and never bring results', async () => {
  const { current, edit, finish } = scenario();
  await finish('analyze', { requirements: rows });
  edit('confirm', { requirement: 'REQ-002', criterion: '禁止调用' });
  edit('exclude', { requirement: 'REQ-003', reason: 'outOfScope' });
  const v = current();
  const test = { requirement: 'REQ-001', condition: 1, test: 'original inclusive boundary' };
  v.proofs = proofPlan(v, [test]);
  edit('update', { title: '小改', delta: '其他要求保持不变' });
  assert.throws(() => edit('delete', { version: 'v1' }), /分析中/);
  await finish('analyze', { requirements: rows });
  const next = current();
  assert.deepEqual(next.rounds, []);
  edit('delete', { version: 'v1' });
  edit('prepare');
  await finish('design', { designs: rows.slice(0, 2).map(row => ({ requirement: row.sourceId, detail: '设计' })) });
  await finish('plan', { proofs: [{ ...test, test: 'unrelated' }], tasks: [{ title: '验证',
    files: [], dependencies: [], requirements: ['REQ-001', 'REQ-002'], acceptance: '验证测试' }] });
  assert.equal(next.proofs[0].test, test.test);
  assert.ok(next.proofs[0].inherited);
  edit('mapTest', { ...test, test: 'renamed' });
  assert.equal(next.proofs[0].test, 'renamed');
  edit('develop', { approve: true });
  assert.throws(() => edit('mapTest', test), /正在执行/);
});

test('rejects placeholders on any line and rejects oversized plans before development', async () => {
  const { current, edit, finish } = scenario();
  await finish('analyze', { requirements: rows });
  assert.throws(() => edit('confirm', { requirement: 'REQ-002', criterion: '导出\nTBD' }), /可验证/);
  edit('confirm', { requirement: 'REQ-002', criterion: '权限生效' });
  edit('exclude', { requirement: 'REQ-003', reason: 'outOfScope' });
  edit('prepare');
  await finish('design', { designs: rows.slice(0, 2).map(row => ({ requirement: row.sourceId, detail: '设计' })) });
  const tasks = [50, 50, 50, 50, 1].map((length, i) => ({
    title: '任务', files: Array.from({ length }, (_, j) => 'file-' + i + '-' + j), dependencies: [],
    requirements: ['REQ-001', 'REQ-002'], acceptance: '校验' }));
  await assert.rejects(finish('plan', { tasks }), /200/);
  assert.equal(current().tasks, null);
  tasks[4].files = ['file-0-0'];
  await finish('plan', { tasks });
  assert.equal(current().tasks.length, 5);
});

test('reads 0.4 requirement-level records without adding evidence to old rounds', () => {
  const old = { id: 'v1', title: '历史', source: '历史', requirements: [{ id: 'REQ-001', title: '范围',
    status: 'confirmed', criterion: '首尾包含\n拒绝超限' }], design: { state: 'approved' },
    tasks: [{ id: 1, status: 'DONE', files: [] }], rounds: [{ candidate: 'original', sessionId: 'old',
      checks: [{ requirement: 'REQ-001', result: 'PASS', actual: '已测', evidence: '历史摘要' }] }] };
  const state = { revision: 1, versions: [old] };
  const before = JSON.stringify(old);
  const view = viewDelivery(state).version;
  assert.equal(view.rounds[0].checks.length, 1);
  assert.match(deliveryReport(view, '历史已通过'), /旧版需求级记录/);
  assert.equal(JSON.stringify(old), before);
  editDelivery(state, { action: 'recheck', revision: 1, version: 'v1' });
  assert.equal(old.job.readOnlyRun, true);
  assert.equal(old.rounds[0].candidate, 'original');
});
