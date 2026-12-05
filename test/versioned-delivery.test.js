import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDeliveryStore, deliveryCandidate, editDelivery, endDeliveryTurn, organizeRequirements,
  prdStatus, reportDelivery, viewDelivery } from '../lib/versioned-delivery.js';

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yansu-version-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const source = '# 导出\n\n## REQ-001 范围\n- 验收标准：31 天范围通过\n\n## REQ-002 权限\n- 状态：待确认\n- 验收标准：拒绝无权限操作';

test('keeps uploaded content raw until organized and versions a full revision independently', async t => {
  const root = await fixture(t);
  const store = createDeliveryStore();
  const apply = input => store.change(root, state => editDelivery(state, input));
  const raw = await apply({ revision: 0, action: 'create', title: '导出', source });
  assert.equal(viewDelivery(raw).version.status, 'raw');
  await assert.rejects(apply({ revision: 1, action: 'design', version: 'v1' }), /确认本版需求/);
  const parsed = await apply({ revision: 1, action: 'organize', version: 'v1' });
  assert.equal(viewDelivery(parsed).version.status, 'pending');
  await assert.rejects(apply({ revision: 1, action: 'confirm', version: 'v1', requirement: 'REQ-002' }), /已变化/);
  await assert.rejects(apply({ revision: 2, action: 'confirm', version: 'v1', requirement: 'REQ-002', criterion: '待定' }), /可验证/);
  const ready = await apply({ revision: 2, action: 'confirm', version: 'v1', requirement: 'REQ-002', criterion: '无权限时返回 403' });
  assert.equal(viewDelivery(ready).version.status, 'ready');
  await assert.rejects(apply({ revision: 3, action: 'update', version: 'v1', title: '导出', source }), /没有变化/);
  const next = await apply({ revision: 3, action: 'update', version: 'v1', title: '导出修订', source: source + '\n- 风险：需复核' });
  assert.equal(viewDelivery(next).current, 'v2');
  assert.equal(viewDelivery(next, 'v1').version.requirements[1].criterion, '无权限时返回 403');
  assert.equal(viewDelivery(next, 'v1').version.readOnly, true);
  await assert.rejects(apply({ revision: 4, action: 'organize', version: 'v1' }), /仅可操作当前/);
});

test('legacy history is discoverable and a duplicate or undefined criterion is gated', async t => {
  const root = await fixture(t);
  await mkdir(join(root, 'docs/PRD.md.versions'), { recursive: true });
  await writeFile(join(root, 'docs/PRD.md'), '<!-- yansu:prd-version v2 -->\n' + source);
  await writeFile(join(root, 'docs/PRD.md.versions/v1.md'), source);
  const legacy = await createDeliveryStore().load(root);
  assert.deepEqual(legacy.versions.map(row => row.id), ['v2', 'v1']);
  assert.equal(viewDelivery(legacy).version.legacy, true);
  assert.equal(legacy.versions[1].tasks, null);
  const rows = organizeRequirements('## REQ-001 首项\n- 验收标准：测试通过\n\n## REQ-001 第二项\n- 验收标准：TBD', '测试');
  assert.equal(new Set(rows.map(row => row.id)).size, 2);
  assert.ok(rows.every(row => row.status === 'pending'));
  assert.equal(prdStatus({ requirements: rows }), 'pending');
});

test('requires independent sessions and complete evidence, then repairs once and auto-closes on pass', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'result.txt'), 'candidate');
  const data = { revision: 0, versions: [] };
  const edit = (action, more) => editDelivery(data, { revision: 0, version: 'v1', action, ...more });
  edit('create', { title: '导出', source });
  const version = data.versions[0];
  edit('organize');
  edit('confirm', { requirement: 'REQ-002', criterion: '无权限时返回 403' });
  async function start(id) {
    version.job.sessionId = id;
    version.job.status = 'running';
    if (version.job.phase === 'verify') version.job.candidate = await deliveryCandidate(root, version);
  }
  const report = (id, action, more = {}, commandFor) => reportDelivery(root, version, id, { runId: version.job.id, action, ...more }, undefined, commandFor);
  edit('design');
  await start('design-session');
  await assert.rejects(report('unrelated', 'design', { designs: [] }), /执行会话/);
  const designs = version.requirements.map(row => ({ requirement: row.id, detail: '按范围校验并添加测试' }));
  await report('design-session', 'design', { designs });
  assert.equal(endDeliveryTurn(version, 'design-session'), true);
  edit('approve');
  edit('plan');
  await start('plan-session');
  const tasks = [{ title: '导出', acceptance: '范围和权限均验证通过', requirements: ['REQ-001', 'REQ-002'], dependencies: [], files: ['result.txt'] }];
  await assert.rejects(report('plan-session', 'plan', { tasks: [{ ...tasks[0], requirements: ['REQ-001'] }] }), /覆盖所有/);
  await assert.rejects(report('plan-session', 'plan', { tasks: [{ ...tasks[0], dependencies: [1] }] }), /前序任务/);
  await report('plan-session', 'plan', { tasks });
  endDeliveryTurn(version, 'plan-session');
  edit('develop');
  await start('dev-session');
  await assert.rejects(report('dev-session', 'implemented'), /全部任务/);
  await report('dev-session', 'startTask', { task: 1 });
  await report('dev-session', 'finishTask', { task: 1 });
  await report('dev-session', 'implemented', { files: ['result.txt'] });
  endDeliveryTurn(version, 'dev-session');
  assert.equal(version.job.phase, 'verify');
  await start('verify-session');
  const checks = version.requirements.map(row => ({ requirement: row.id, result: 'PASS', actual: '符合标准', evidence: '通过本地测试' }));
  await assert.rejects(report('dev-session', 'verified', { checks }), /执行会话/);
  await assert.rejects(report('verify-session', 'verified', { checks: checks.slice(1) }), /逐条覆盖/);
  await assert.rejects(report('verify-session', 'verified', { checks: checks.map(row => ({ ...row, command: 'npm test' })) }, () => ({ exitCode: 1 })), /实际测试命令未通过/);
  await writeFile(join(root, 'result.txt'), 'unexpected changes');
  await assert.rejects(report('verify-session', 'verified', { checks }), /候选文件已变化/);
  await writeFile(join(root, 'result.txt'), 'candidate');
  await report('verify-session', 'verified', { checks: [{ ...checks[0], result: 'FAIL' }, checks[1]] });
  endDeliveryTurn(version, 'verify-session');
  assert.equal(version.job.phase, 'repair');
  await start('repair-session');
  await report('repair-session', 'implemented', { files: ['result.txt'] });
  endDeliveryTurn(version, 'repair-session');
  await start('recheck-session');
  await report('recheck-session', 'verified', { checks });
  endDeliveryTurn(version, 'recheck-session');
  assert.equal(version.rounds.length, 2);
  assert.equal(version.job, null);
});

test('unverified checkout remains blocked and keeps evidence', async t => {
  const root = await fixture(t);
  const version = {
    id: 'v1', rounds: [],
    requirements: [{ id: 'REQ-001', status: 'confirmed' }],
    tasks: [{ id: 1, files: [] }],
    job: { id: 'v', sessionId: 'verifier', phase: 'verify', status: 'running', autoRepairs: 0 },
  };
  version.job.candidate = await deliveryCandidate(root, version);
  await reportDelivery(root, version, 'verifier', { runId: 'v', action: 'verified',
    checks: [{ requirement: 'REQ-001', result: 'UNVERIFIED', actual: '环境不可用', evidence: '缺少测试账号' }] });
  endDeliveryTurn(version, 'verifier');
  assert.equal(version.job.status, 'blocked');
  assert.equal(version.job.phase, 'verify');
  assert.match(version.job.reason, /缺少验证条件/);
});
