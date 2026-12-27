import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { assertBinding, assertSessionEnvironment, assertWorkspaceCurrent, resolveSessionWorkspace, resolveWorkspace } from '../lib/host-workspace.js';

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yansu-host-test-')));
  const nested = join(root, 'nested');
  const sibling = join(root, 'other');
  await Promise.all([mkdir(nested), mkdir(sibling)]);
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, nested, sibling };
}
function legacy(rows) {
  return { list: () => rows, get: id => rows.find(w => w.id === id) };
}
function modern(rows, paths) {
  const environments = new Map(Object.entries(paths).map(([id, dirs]) => [id, {
    id, resources: dirs.map(path => ({ kind: 'dir', path })),
  }]));
  return { ...legacy(rows), environments: {
    get: id => environments.get(id),
    mainDirectory: id => environments.get(id).resources[0].path,
  }, set: (id, dirs) => environments.set(id, { id, resources: dirs.map(path => ({ kind: 'dir', path })) }) };
}
const workspace = (id, env, ...sessionIds) => ({ id, title: id, defaultEnvironmentId: env, sessionIds });

test('legacy root and ungrouped cwd fallback retain the deepest matching workspace', async t => {
  const { root, nested } = await fixture(t);
  const outer = { id: 'outer', path: root, sessionIds: ['owned'] };
  const inner = { id: 'inner', path: nested, sessionIds: [] };
  const registry = legacy([outer, inner]);
  assert.equal(resolveWorkspace(registry, outer).root, root);
  assert.equal((await resolveSessionWorkspace(registry, 'ungrouped', nested)).id, 'inner');
  assert.equal((await resolveSessionWorkspace(registry, 'owned', nested)).id, 'outer');
});

test('0.4 resolves a single directory via the environment API without Workspace.path', async t => {
  const { root } = await fixture(t);
  const row = workspace('one', 'e1', 's1');
  const registry = modern([row], { e1: [root] });
  const resolved = resolveWorkspace(registry, row);
  assert.equal(resolved.root, root);
  assert.equal(resolved.environmentId, 'e1');
  assert.equal((await resolveSessionWorkspace(registry, 's1', root)).id, 'one');
  assert.equal(assertWorkspaceCurrent(registry, resolved, 's1').root, root);
});

test('0.4 refuses unowned sessions even when cwd is within a registered root', async t => {
  const { root } = await fixture(t);
  const row = workspace('one', 'e1', 's1');
  const registry = modern([row], { e1: [root] });
  await assert.rejects(resolveSessionWorkspace(registry, 'unowned', root), /尚未加入/);
});

test('session ownership wins; outside-owner cwd cannot select another workspace', async t => {
  const { nested, sibling } = await fixture(t);
  const registry = modern([workspace('one', 'e1', 's1'), workspace('two', 'e2')], { e1: [nested], e2: [sibling] });
  await assert.rejects(resolveSessionWorkspace(registry, 's1', sibling), /不在所属工作区/);
  const old = legacy([{ id: 'one', path: nested, sessionIds: ['s1'] }, { id: 'two', path: sibling, sessionIds: [] }]);
  await assert.rejects(resolveSessionWorkspace(old, 's1', sibling), /不在所属工作区/);
});

test('rejects a multi-directory workspace and missing environment rather than using partial evidence', async t => {
  const { root, sibling } = await fixture(t);
  const multi = workspace('multi', 'e1', 's1');
  const missing = workspace('missing', 'unknown');
  const registry = modern([multi, missing], { e1: [root, sibling] });
  assert.throws(() => resolveWorkspace(registry, multi), /仅支持单目录/);
  assert.throws(() => resolveWorkspace(registry, missing), /环境不存在/);
  await assert.rejects(resolveSessionWorkspace(registry, 's1', root), /仅支持单目录/);
});

test('rejects two workspace IDs sharing the same .yansu ledger', async t => {
  const { root } = await fixture(t);
  const first = workspace('one', 'e1', 's1');
  const second = workspace('two', 'e2', 's2');
  const registry = modern([first, second], { e1: [root], e2: [root] });
  assert.throws(() => resolveWorkspace(registry, first), /共享同一主目录/);
  assert.throws(() => resolveWorkspace(registry, second), /共享同一主目录/);
});

test('dispatch guards against changed roots, added resources, and re-assigned sessions', async t => {
  const { nested, sibling } = await fixture(t);
  const first = workspace('one', 'e1', 's1');
  const registry = modern([first], { e1: [nested] });
  const snapshot = resolveWorkspace(registry, first);
  registry.set('e1', [sibling]);
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot, 's1'), /目录已变化/);
  registry.set('e1', [nested, sibling]);
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot, 's1'), /仅支持单目录/);
  registry.set('e1', [nested]);
  first.sessionIds = ['s2'];
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot, 's1'), /不属于/);
});

test('changing only environment or workspace identity invalidates a snapshot, renaming does not', async t => {
  const { root } = await fixture(t);
  const row = workspace('one', 'e1', 's');
  const registry = modern([row], { e1: [root], e2: [root] });
  const snapshot = resolveWorkspace(registry, row);
  row.title = 'renamed';
  assertWorkspaceCurrent(registry, snapshot, 's');
  row.defaultEnvironmentId = 'e2';
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot, 's'), /环境或目录/);
  assert.throws(() => assertBinding(resolveWorkspace(registry, row), snapshot.binding), /环境或目录/);
  row.defaultEnvironmentId = 'e1';
  registry.get = () => workspace('other', 'e1', 's');
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot), /标识/);
});

test('invalid environment identity, unsupported resource or broken store never fall back to path', async t => {
  const { root, sibling } = await fixture(t);
  const row = { ...workspace('one', 'e1'), path: sibling };
  const registry = modern([row], { e1: [root] });
  const env = registry.environments.get('e1');
  env.id = 'other';
  assert.throws(() => resolveWorkspace(registry, row), /标识/);
  env.id = 'e1';
  env.resources[0].kind = 'file';
  assert.throws(() => resolveWorkspace(registry, row), /仅支持单目录/);
  env.resources[0].kind = 'dir';
  registry.environments.mainDirectory = () => sibling;
  assert.throws(() => resolveWorkspace(registry, row), /主目录已变化/);
  delete registry.environments.mainDirectory;
  assert.throws(() => resolveWorkspace(registry, row), /不可用/);
});

test('duplicated, conflicting and moved session ownership blocks dispatch', async t => {
  const { nested, sibling } = await fixture(t);
  const first = workspace('one', 'e1', 's');
  const second = workspace('two', 'e2');
  const registry = modern([first, second], { e1: [nested], e2: [sibling] });
  const snapshot = resolveWorkspace(registry, first);
  second.sessionIds.push('s');
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot, 's'), /不明确/);
  await assert.rejects(resolveSessionWorkspace(registry, 's', nested), /不明确/);
  first.sessionIds = [];
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot, 's'), /不属于/);
  second.getSessionHeaders = () => [{ id: 's', cwd: nested }];
  assert.throws(() => assertWorkspaceCurrent(registry, resolveWorkspace(registry, second), 's'), /初始目录/);
  registry.resolveBySession = () => first;
  await assert.rejects(resolveSessionWorkspace(registry, 's', sibling), /不一致/);
});

test('turn start may precede the first step but tools and completion require the latest recorded environment', async t => {
  const { root, nested } = await fixture(t);
  const snapshot = { root, environmentId: 'e1' };
  const events = [];
  const session = { header: { cwd: root }, get seq() { return events.length; },
    readEvents: async (from, to) => events.slice(from, to) };
  await assertSessionEnvironment(snapshot, session, true);
  await assert.rejects(assertSessionEnvironment(snapshot, session), /环境/);
  events.push({ type: 'environment/change', data: { id: 'e1' } });
  await assertSessionEnvironment(snapshot, session);
  events.push({ type: 'turn/start' }, { type: 'environment/change', data: { id: 'e2' } });
  await assert.rejects(assertSessionEnvironment(snapshot, session, true), /环境/);
  await assert.rejects(assertSessionEnvironment(snapshot, session), /环境/);
  session.header.cwd = nested;
  await assert.rejects(assertSessionEnvironment({ root, environmentId: 'e2' }, session), /初始目录/);
  await assertSessionEnvironment({ root }, {});
});

test('deleted roots, replacement symlinks, files and relative cwd fail closed', async t => {
  const { nested, sibling } = await fixture(t);
  const row = workspace('one', 'e1', 's');
  const registry = modern([row], { e1: [nested] });
  const snapshot = resolveWorkspace(registry, row);
  await assert.rejects(resolveSessionWorkspace(registry, 's', '.'), /无效/);
  const file = join(nested, 'file');
  await writeFile(file, '');
  await assert.rejects(resolveSessionWorkspace(registry, 's', file), /工作目录/);
  await rm(nested, { recursive: true });
  assert.throws(() => assertWorkspaceCurrent(registry, snapshot), /工作目录/);
  await symlink(sibling, nested, 'dir');
  assert.throws(() => resolveWorkspace(registry, row), /实际路径/);
});

test('legacy fallback ignores unrelated missing projects but refuses equal roots', async t => {
  const { root } = await fixture(t);
  const rows = [{ id: 'one', sessionIds: [], path: root }, { id: 'old', sessionIds: [], path: join(root, 'absent') }];
  const registry = legacy(rows);
  assert.equal((await resolveSessionWorkspace(registry, 's', root)).id, 'one');
  rows.push({ id: 'same', sessionIds: [], path: root + '/' });
  await assert.rejects(resolveSessionWorkspace(registry, 's', root), /不明确/);
});
