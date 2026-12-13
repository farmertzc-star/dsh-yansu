import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activeVersion, createDeliveryStore, deliveryCandidate, deliveryPrompt, editDelivery, endDeliveryTurn, organizeRequirements,
  prdStatus, reportDelivery, viewDelivery } from '../lib/versioned-delivery.js';

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yansu-version-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const source = '# 导出\n\n## REQ-001 范围\n- 验收标准：31 天范围通过\n\n## REQ-002 权限\n- 状态：待确认\n- 验收标准：拒绝无权限操作';
const analysis = [
  { sourceId: 'REQ-001', title: '范围', excerpt: '31 天范围通过', description: '支持导出 31 天范围',
    criterion: '31 天范围通过' },
  { sourceId: 'REQ-002', title: '权限', excerpt: '拒绝无权限操作', description: '校验导出权限',
    question: '拒绝无权限操作时返回哪个状态码？', suggestion: '无权限时返回 403' },
];

function startJob(version, sessionId) {
  Object.assign(version.job, { sessionId, status: 'running' });
}

async function finishIntake(version, rows = analysis) {
  startJob(version, 'analyst');
  await reportDelivery(null, version, 'analyst', { runId: version.job.id, action: 'analyze', requirements: rows });
  assert.equal(endDeliveryTurn(version, 'analyst'), true);
}

test('starts analysis on import and versions a full revision independently', async t => {
  const root = await fixture(t);
  const store = createDeliveryStore();
  const apply = input => store.change(root, state => editDelivery(state, input));
  const raw = await apply({ revision: 0, action: 'create', title: '导出', source });
  assert.equal(viewDelivery(raw).version.status, 'analyzing');
  const parsed = await store.change(root, async state => {
    await finishIntake(activeVersion(state));
    return true;
  });
  assert.equal(viewDelivery(parsed).version.status, 'pending');
  await assert.rejects(apply({ revision: 2, action: 'design', version: 'v1' }), /确认本版需求/);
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
  await finishIntake(version);
  edit('confirm', { requirement: 'REQ-002', criterion: '无权限时返回 403' });
  async function start(id) {
    startJob(version, id);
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
  const proofs = version.requirements.map(row => ({ requirement: row.id, condition: 1, test: row.title }));
  await report('plan-session', 'plan', { tasks, proofs });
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
  const execution = (_, test) => ({ exitCode: 0, matched: 'ok 1 - ' + test });
  for (const check of checks) check.command = 'node --test';
  await report('verify-session', 'verified', { checks: [{ ...checks[0], result: 'FAIL' }, checks[1]] }, execution);
  endDeliveryTurn(version, 'verify-session');
  assert.equal(version.job.phase, 'repair');
  await start('repair-session');
  await report('repair-session', 'implemented', { files: ['result.txt'] });
  endDeliveryTurn(version, 'repair-session');
  await start('recheck-session');
  await report('recheck-session', 'verified', { checks }, execution);
  endDeliveryTurn(version, 'recheck-session');
  assert.equal(version.rounds.length, 2);
  assert.equal(version.job, null);
});

test('uses only analyzed deliverables, checks source evidence, and resolves pending items atomically', async () => {
  const data = { revision: 0, versions: [] };
  const edit = (action, fields = {}) => editDelivery(data, { revision: 0, version: 'v1', action, ...fields });
  edit('create', { title: '导出', source: '# 背景\n客户目前手工处理。\n\n' + source + '\n\n## 用户场景\n批量录入需另行讨论' });
  const version = activeVersion(data);
  assert.match(deliveryPrompt(version), /背景、目标、用户画像/);
  assert.match(deliveryPrompt(version), /客户目前手工处理/);
  startJob(version, 'analyst');
  await assert.rejects(reportDelivery(null, version, 'analyst', { runId: version.job.id, action: 'analyze',
    requirements: [{ ...analysis[0], excerpt: '没有出现在 PRD 原文中' }] }), /原文摘录/);
  await finishIntake(version, [...analysis, { title: '批量录入', excerpt: '批量录入需另行讨论', description: '批量录入',
    question: '批量录入是否进入本版？' }]);
  assert.deepEqual(version.requirements.map(item => item.title), ['范围', '权限', '批量录入']);
  const [clear, pending, accidental] = version.requirements;
  assert.equal(clear.status, 'confirmed');
  const adopt = { requirement: pending.id, useSuggestion: true };
  assert.throws(() => edit('confirmBatch', { decisions: [adopt, { requirement: accidental.id, useSuggestion: true }] }), /有效/);
  assert.equal(pending.status, 'pending');
  edit('confirmBatch', { decisions: [adopt] });
  edit('exclude', { requirement: accidental.id, reason: 'outOfScope', note: '待下个版本定范围' });
  assert.equal(pending.criterion, '无权限时返回 403');
  assert.equal(prdStatus(version), 'ready');
  edit('design');
  const contract = deliveryPrompt(version).split('【PRD 原文】')[0];
  assert.doesNotMatch(contract, /批量录入|客户目前手工处理/);
});

test('empty analysis advances without confirmation only when there is a deliverable', async () => {
  const data = { revision: 0, versions: [] };
  editDelivery(data, { revision: 0, action: 'create', title: '背景说明', source: '当前手工处理' });
  await finishIntake(activeVersion(data), []);
  assert.equal(viewDelivery(data).version.status, 'empty');
  assert.throws(() => editDelivery(data, { revision: 0, version: 'v1', action: 'design' }), /确认本版需求/);
});

test('resumes an older acceptance baseline while newer work is unstarted and deletes versions without reusing IDs', async t => {
  const root = await fixture(t);
  const store = createDeliveryStore();
  await writeFile(join(root, 'original.md'), source);
  const oldJob = { id: 'old-verifier', phase: 'verify', status: 'blocked', reason: '等待测试' };
  await store.change(root, data => {
    data.versions.push({ id: 'v2', title: '新稿', source, rounds: [], requirements: null },
      { id: 'v1', title: '已开发版本', source, rounds: [], job: oldJob, tasks: [{ status: 'DONE' }],
        requirements: [{ id: 'REQ-001', status: 'confirmed', criterion: '原版验收条件' }] });
    return true;
  });
  const edit = (revision, version, action, fields) =>
    store.change(root, data => editDelivery(data, { revision, version, action, ...fields }));
  assert.equal(viewDelivery(await store.load(root), 'v1').version.canActivate, true);
  let data = await edit(1, 'v1', 'activate');
  assert.deepEqual(data.versions.map(row => row.id), ['v2', 'v1']);
  assert.equal(viewDelivery(data).current, 'v1');
  data = await edit(2, 'v1', 'retry');
  assert.match(deliveryPrompt(activeVersion(data)), /原版验收条件/);
  await assert.rejects(edit(3, 'v1', 'delete'), /正在执行/);
  data = await edit(3, 'v2', 'delete');
  assert.equal(viewDelivery(data, 'v2').version.id, 'v1');
  await store.change(root, state => {
    activeVersion(state).job.status = 'blocked';
    return true;
  });
  data = await edit(5, 'v1', 'delete');
  assert.equal(viewDelivery(data).version, null);
  assert.equal(await readFile(join(root, 'original.md'), 'utf8'), source);
  data = await edit(6, null, 'create', { title: '新 PRD', source });
  assert.equal(viewDelivery(data).current, 'v3');
});

test('records user cooperation for the correct requirement and resumes only on a valid reply', async () => {
  const version = {
    id: 'v1', rounds: [], title: '导出', source,
    requirements: [{ id: 'REQ-001', status: 'confirmed' }],
    job: { id: 'verify-original', sessionId: 'verifier', phase: 'verify', status: 'running', sessions: [] },
  };
  const data = { revision: 0, versions: [version] };
  const edit = (action, fields) => editDelivery(data, { revision: 0, version: 'v1', action, ...fields });
  const request = (kind, requirement) => reportDelivery(null, version, 'verifier', {
    runId: version.job.id, action: 'requestInput', kind, requirement, detail: '在真实设备复核导出权限',
  });
  await assert.rejects(request('approval', 'REQ-999'), /有效需求/);
  await request('approval', 'REQ-001');
  const approval = version.inputRequests[0];
  assert.equal(endDeliveryTurn(version, 'verifier'), false);
  assert.throws(() => edit('retry'), /先处理/);
  assert.throws(() => edit('resolveInput', { request: approval.id, decision: 'provide', note: '是' }), /有效的协作操作/);
  edit('resolveInput', { request: approval.id, decision: 'reject', note: '请用仿真设备' });
  assert.equal(version.job.status, 'blocked');
  edit('retry');
  assert.match(deliveryPrompt(version), /请用仿真设备/);
  assert.match(deliveryPrompt(version), /在 Harness 单独批准/);
  startJob(version, 'verifier');
  await request('info', 'REQ-001');
  const input = version.inputRequests[1];
  assert.throws(() => edit('resolveInput', { request: input.id, decision: 'provide', note: ' ' }), /回复内容/);
  edit('resolveInput', { request: input.id, decision: 'provide', note: '仿真设备已就绪' });
  assert.equal(version.job.status, 'dispatching');
  assert.equal(version.job.phase, 'verify');
  assert.match(deliveryPrompt(version), /仿真设备已就绪/);
  assert.throws(() => edit('resolveInput', { request: input.id, decision: 'provide', note: '重复提交' }), /正在执行/);
  startJob(version, 'verifier');
  await request('approval', 'REQ-001');
  edit('resolveInput', { request: version.inputRequests[2].id, decision: 'approve' });
  assert.equal(version.job.status, 'dispatching');
  assert.equal(version.inputRequests[2].response.decision, 'approve');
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
