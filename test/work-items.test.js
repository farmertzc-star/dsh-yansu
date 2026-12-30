import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile, mkdir, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createWorkStore, workReport, workRequest, modelForWork, parseWorkResult } from '../lib/work-items.js';

const start = (kind = 'find') => ({ action: 'start', requestId: randomUUID(), kind, goal: '订单待支付', model: 'fixture' });
const done = JSON.stringify({ summary: '消费超时', next: '核实转换', evidence: [{ id: 'E2', quote: 'timeout', observation: '超时' }], located: true });
async function fixture(t, execute = async () => done) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yansu-items-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ws = { root, binding: 'A' };
  const factory = () => createWorkStore({ check() {}, model: () => ({ label: 'fixture', execute }) });
  const store = factory();
  t.after(() => store.dispose());
  const edit = input => store.edit(ws, input);
  const read = async id => (await store.view(ws, id)).item;
  async function until(id, status) {
    for (let n = 0; n < 100; n++) {
      const item = await read(id);
      if (item.status === status) return item;
      await wait(5);
    }
    assert.fail('未进入 ' + status);
  }
  return { store, ws, root, edit, read, until, factory };
}

test('draft and subsequent rounds preserve evidence, survive restart and never change PRD data', async t => {
  const { root, edit, until, factory, ws } = await fixture(t, async request => request.input.length > 1 ? done :
    JSON.stringify({ summary: '未收到日志', next: '检查日志', question: '请补充消费记录' }));
  await mkdir(join(root,'.yansu'));
  const baseline = join(root, '.yansu/delivery.json');
  await writeFile(baseline, 'original');
  const input = start();
  const draft = await edit({ ...input, action: 'draft' });
  const { id } = await edit({ ...input, id: draft.id, revision: draft.revision });
  assert.equal(id, draft.id);
  const first = await until(id, 'waiting');
  await assert.rejects(edit({ action: 'resume', id, revision: first.revision, model: 'fixture' }), /补充信息/);
  await assert.rejects(edit({ action: 'finish', id, revision: first.revision, located: true }), /证据不足/);
  await edit({ action: 'resume', id, revision: first.revision, model: 'fixture', reply: 'event A\ntimeout' });
  const second = await until(id, 'review');
  assert.equal(second.rounds[0].result.question, '请补充消费记录');
  assert.equal(second.rounds[1].result.evidence[0].line, 2);
  await edit({ action: 'finish', id, revision: second.revision, located: true });
  const finished = (await factory().view(ws, id)).item;
  assert.equal(finished.status, 'located');
  assert.match(workReport(finished), /timeout/);
  assert.doesNotMatch(workReport(finished), /event A/);
  await assert.rejects(edit({ action: 'resume', id, revision: finished.revision }), /只读/);
  await edit({ action: 'delete', id, revision: finished.revision });
  assert.equal(await readFile(baseline, 'utf8'), 'original');
});

test('running requests serialize, drafts stay editable, abort waits for exit, duplicate sends do not rerun', async t => {
  let settle, count = 0;
  const { edit, ws, store, until } = await fixture(t, () => new Promise(resolve => { count++; settle = resolve; }));
  const input = start();
  const [a, b] = await Promise.all([edit(input), edit(input)]);
  assert.equal(a.id, b.id);
  assert.equal(count, 1);
  await assert.rejects(edit(start('free')), /已有事项/);
  await edit({ ...start(), action: 'draft' });
  await edit({ id: a.id, revision: a.revision, action: 'pause' });
  await assert.rejects(store.idle(ws), /等待/);
  settle(done);
  const paused = await until(a.id, 'paused');
  assert.equal(paused.rounds[0].result, undefined);
  await store.idle(ws);
  await assert.rejects(edit({ id: a.id, revision: a.revision, action: 'stop' }), /已更新/);
  await edit({ id: a.id, revision: paused.revision, action: 'stop' });
  assert.equal((await store.view(ws)).rows.length, 2);
});

test('attachments and workspace boundaries are enforced even for crafted work requests', async t => {
  const { edit, ws, store, root } = await fixture(t);
  for (const file of [{ name: 'bad.md', content: '\0bad' }, { name: 'x.csv', content: '你'.repeat(400000) },
    { name: '../file.txt', content: 'hello' }, { name: 'x.bin', content: 'foo' }]) {
    await assert.rejects(edit({ ...start(), files: [file] }));
  }
  await assert.rejects(edit({ ...start('free'), paths: ['a'] }), /只读/);
  await assert.rejects(edit({ ...start(), model: 'other' }), /默认模型/);
  await assert.rejects(edit(start('prd')), /新建需求/);
  const { id } = await edit({ ...start(), action: 'draft' });
  const other = { ...ws, binding: 'B' };
  assert.equal((await store.view(other)).rows.length, 0);
  await assert.rejects(store.view(other, id), /找不到/);
  await assert.rejects(store.view(ws, '../other'), /编号/);
  const folder = join(root, '.yansu/work');
  await symlink(join(folder, id + '.json'), join(folder, 'W-' + 'f'.repeat(36) + '.json'));
  await assert.rejects(store.view(ws, 'W-' + 'f'.repeat(36)), /实际文件/);
});

test('unmatched quotes, partial context and model errors cannot become located', async t => {
  const { edit, until } = await fixture(t, async () => 'not-json');
  const request = workRequest({ goal: 'a', files: [], rounds: [] });
  assert.equal(parseWorkResult(done, request).located, false);
  const partial = workRequest({ goal: 'a', files: [{ name: 'file', content: 'timeout'.repeat(10000) }], rounds: [] });
  const result = parseWorkResult(done, partial);
  assert.deepEqual(result.truncated, ['E2']);
  assert.equal(result.located, false);
  const { id } = await edit(start());
  const item = await until(id, 'error');
  await assert.rejects(edit({ id, revision: item.revision, action: 'finish' }), /尚无/);
});

test('interrupted read-only work is recoverable and cannot replay without explicit resume', async t => {
  const { edit, factory, ws } = await fixture(t);
  const draft = await edit({ ...start(), action: 'draft' });
  const path = join(ws.root, '.yansu/work', draft.id + '.json');
  const data = JSON.parse(await readFile(path));
  data.status = 'running';
  data.rounds.push({ id: randomUUID(), startedAt: Date.now(), files: [] });
  await writeFile(path, JSON.stringify(data));
  const view = await factory().view(ws, draft.id);
  assert.equal(view.item.status, 'error');
  assert.match(view.item.rounds[0].reason, /中断/);
  assert.equal((await readdir(join(ws.root, '.yansu/work'))).length, 1);
});

test('model adapter only sends text, accepts terminal answers and ignores private reasoning', async () => {
  const services = { agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'one' }) },
    llm: { async prepareCall(config) { return { config, async *stream(options) {
      assert.equal(options.tools, undefined);
      assert.equal(options.messages.length, 1);
      yield { type: 'block-end', block: { type: 'reasoning', text: 'private' } };
      yield { type: 'block-end', block: { type: 'text', text: 'public' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    } }; } } };
  const model = modelForWork({ get: key => services[key] });
  assert.equal(await model.execute({ system: 'test', prompt: 'test' }, new AbortController().signal), 'public');
  assert.equal(modelForWork({ get: () => undefined }), null);
});

test('missing root or mismatched sandbox disables local writes', async () => {
  const { writableHost } = await import('../lib/work-files.js');
  const fs = { sandboxMode: 'workspace-write', resolve() {}, stat() {}, writeText() {} };
  let policy = { mode: 'workspace-write', workspaceRoot: '/work' };
  const ctx = { get: key => key === 'fs' ? fs : { resolve: () => policy } };
  assert.ok(writableHost(ctx, { root: '/work/demo' }));
  assert.equal(writableHost(ctx, { root: '/work-private' }), null);
  policy = { mode: 'read-only' };
  assert.equal(writableHost(ctx, { root: '/work/demo' }), null);
});

test('file suggestions require matching preview, fresh original, explicit application and verified final file', async t => {
  const { ws, root } = await fixture(t);
  const content = 'new contents\n';
  const path = 'file.md';
  const file = join(root, path);
  const write = async value => writeFile(file, value);
  await write('before');
  let applied = 0;
  const host = () => ({ authorize: () => ({ mode: 'workspace-write', workspaceRoot: root }), fs: {
    async resolve(name, { cwd }) { return { displayPath: join(cwd, name) }; },
    async stat() { return { version: 'known' }; },
    async writeText(target, value, intent) {
      assert.equal(target.displayPath, file);
      assert.deepEqual(intent, { kind: 'replaceIfVersion', version: 'known' });
      applied++;
      await write(value);
    },
  } });
  const store = createWorkStore({ check() {}, host, model: () => ({ label: 'fixture', async execute({ prompt }) {
    assert.match(prompt, /before/);
    return JSON.stringify({ summary: '替换说明', next: '人工复查', content });
  } }) });
  const edit = input => store.edit(ws, input);
  const request = { ...start('free'), write: true, verify: 'read', path };
  await symlink(file, join(root, 'alias.md'));
  for (const path of ['alias.md', '../a.md', '/a.md', '.yansu/test.md', '.git/hooks/test.md', 'a/*.md']) {
    await assert.rejects(edit({ ...request, path }));
  }
  const { id } = await edit(request);
  let item;
  for (let i = 0; i < 100; i++) {
    item = (await store.view(ws, id)).item;
    if (item.status === 'review') break;
    await wait(5);
  }
  assert.equal(item.status, 'review');
  assert.equal(applied, 0);
  const approval = { id, revision: item.revision, path, before: 'before', content, action: 'apply' };
  await assert.rejects(edit({ ...approval, content: 'other' }), /预览/);
  await assert.rejects(edit({ ...approval, action: 'finish', note: 'OK' }), /应用后/);
  await write('outside change');
  await assert.rejects(edit(approval), /文件已变化/);
  assert.equal(await readFile(file, 'utf8'), 'outside change');
  await write('before');
  const updated = await edit(approval);
  assert.equal(applied, 1);
  assert.equal(await readFile(file, 'utf8'), content);
  const finish = { id, revision: updated.revision, action: 'finish' };
  await assert.rejects(edit(finish), /核对说明/);
  await write('another change');
  await assert.rejects(edit({ ...finish, note: 'OK' }), /文件已变化/);
  await write(content);
  assert.equal((await edit({ ...finish, note: '已核对' })).status, 'done');
  assert.match(workReport((await store.view(ws, id)).item), /更新 file.md/);
});

test('supplementary materials cannot force a tool call or authorize a changed path', async t => {
  const { root, edit, until } = await fixture(t);
  await writeFile(join(root, 'test.js'), 'timeout');
  const { id } = await edit({ ...start(), path: 'test.js' });
  const item = await until(id, 'review');
  assert.equal(item.rounds[0].result.evidence[0].name, 'test.js');
  await assert.rejects(edit({ id, action: 'resume', revision: item.revision, path: 'other.txt' }), /重新确认/);
  assert.equal((await edit({ id, action: 'finish', revision: item.revision, located: false })).status, 'limited');
  assert.equal(await readFile(join(root, 'test.js'), 'utf8'), 'timeout');
});

test('0.5 historical delivery, review candidate and active version survive work intake, deletion and recovery', async t => {
  const { createDeliveryStore, deliveryCandidate, viewDelivery } = await import('../lib/versioned-delivery.js');
  const { root, edit, until, store, ws } = await fixture(t);
  const version = { id: 'v1', title: '历史导出', source: '# 导出', tasks: [{ id: 1, files: ['export.js'], status: 'DONE' }],
    requirements: [], design: { state: 'approved' }, rounds: [], job: null };
  await writeFile(join(root, 'export.js'), 'export const max = 7;');
  const candidate = await deliveryCandidate(root, version);
  version.rounds.push({ candidate, completedAt: 99, checks: [{ result: 'PASS' }] });
  const file = join(root, '.yansu/delivery.json');
  const prior = JSON.stringify({ schema: 1, activeVersionId: 'v1', revision: 17, versions: [version] });
  await mkdir(join(root, '.yansu'));
  await writeFile(file, prior);
  const { id } = await edit(start());
  const item = await until(id, 'review');
  const unchanged = await store.view(ws, id, String(item.revision));
  assert.equal(unchanged.unchanged, true);
  assert.equal(unchanged.item, null);
  const original = viewDelivery(await createDeliveryStore().load(root));
  assert.equal(original.current, 'v1');
  assert.equal(original.versions[0].passed, true);
  assert.equal(original.versions[0].updatedAt, 99);
  assert.equal(await deliveryCandidate(root, version), candidate);
  const finished = await edit({ id, revision: item.revision, action: 'finish' });
  await edit({ id, revision: finished.revision, action: 'delete' });
  assert.equal(await readFile(file, 'utf8'), prior);
  await writeFile(join(root, 'export.js'), 'export const max = 31;');
  assert.notEqual(await deliveryCandidate(root, version), candidate);
});
