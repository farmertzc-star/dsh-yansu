import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { resolveWorkspace } from '../lib/host-workspace.js';
import { applyProposal, createWorkHost, projectText } from '../lib/work-files.js';

async function desktop(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'yansu-desktop-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const row = { id: 'project', defaultEnvironmentId: 'env', sessionIds: ['chat'] };
  const registry = { list: () => [row], get: () => row, archivedSessionIds: [], environments: {
    get: id => ({ id, resources: [{ kind: 'dir', path: root }] }), mainDirectory: () => root,
  } };
  const workspace = resolveWorkspace(registry, row);
  const session = { id: 'local', header: { cwd: root }, seq: 0, readEvents: async () => [] };
  const agent = { session, status: 'idle' };
  const base = { mode: 'workspace-write', workspaceRoot: root + '-profile' };
  const scoped = { mode: 'workspace-write', workspaceRoot: root, sessionId: session.id };
  const sandbox = { resolve(request) {
    if (!request) return base;
    assert.deepEqual(request, { session });
    return scoped;
  } };
  const writes = [];
  const fs = {
    sandboxMode: 'workspace-write',
    resolve: (name, { cwd }) => ({ displayPath: join(cwd, name) }),
    stat: () => undefined,
    async writeText(target, content, intent, signal, policy) {
      writes.push({ target, intent, policy });
      await writeFile(target.displayPath, content, { flag: 'wx' });
    },
  };
  const created = [];
  const ctx = {
    workspaceRegistry: registry,
    get: name => ({ fs, sandboxPolicy: sandbox })[name],
    workingDirectory: { get: () => root, host: () => undefined },
    sessionController: { async create(request) {
      created.push(request);
      row.sessionIds.push(session.id);
      return { sessionId: session.id };
    } },
    agents: { get: id => id === session.id ? agent : undefined },
  };
  const host = createWorkHost(ctx);
  const path = 'result.md';
  const source = await projectText(root, path, true);
  const result = { content: 'approved' };
  const item = { kind: 'free', write: true, rounds: [{ source, result }] };
  const apply = input => applyProposal(host(workspace), workspace, item,
    { path, before: null, content: result.content, ...input }, () => {});
  return { host, apply, workspace, row, ctx, agent, session, base, scoped, created, writes, fs };
}

test('Desktop creates one project session only after approval and passes the exact host policy', async t => {
  const { host, workspace, apply, scoped, created, writes } = await desktop(t);
  assert.ok(host(workspace));
  await assert.rejects(apply({ content: 'different' }), /预览/);
  assert.deepEqual(created, []);
  await apply({ sessionId: 'chat' });
  assert.equal(writes[0].policy, scoped);
  assert.deepEqual(writes[0].intent, { kind: 'createIfAbsent' });
  assert.equal(await readFile(join(workspace.root, 'result.md'), 'utf8'), 'approved');
  assert.equal(await host(workspace).authorize(), scoped);
  assert.deepEqual(created, [{ workspaceId: 'project' }]);
});

test('read-only, unavailable services and missing environment bindings cannot open a session', async t => {
  const { workspace, host, base, fs, ctx, created, apply, writes } = await desktop(t);
  assert.equal(host({ ...workspace, environmentId: undefined }), null);
  fs.sandboxMode = 'read-only';
  assert.equal(host(workspace), null);
  fs.sandboxMode = 'workspace-write';
  base.mode = 'read-only';
  assert.equal(host(workspace), null);
  await assert.rejects(apply(), /权限/);
  base.mode = 'workspace-write';
  ctx.sessionController = null;
  assert.equal(host(workspace), null);
  assert.deepEqual([created, writes], [[], []]);
});

test('direct grants are rechecked at application, with no fallback to an unrelated session', async t => {
  const { workspace, host, base, created } = await desktop(t);
  base.additionalWritableRoots = [workspace.root];
  const direct = host(workspace);
  assert.equal(await direct.authorize(), base);
  base.additionalWritableRoots = [];
  assert.equal(await direct.authorize(), null);
  assert.deepEqual(created, []);
});

test('a revoked or mismatched session policy cannot write or be replaced by another grant', async t => {
  const { apply, scoped, workspace, created, writes } = await desktop(t);
  for (const change of [{ mode: 'read-only' }, { mode: 'danger-full-access' },
    { sessionId: 'chat' }, { workspaceRoot: workspace.root + '-other' }]) {
    const previous = { ...scoped };
    Object.assign(scoped, change);
    await assert.rejects(apply(), /权限/);
    Object.assign(scoped, previous);
  }
  assert.equal(created.length, 1);
  assert.deepEqual(writes, []);
});

test('Desktop refuses a busy, remote, moved or detached session before writing', async t => {
  const { apply, agent, ctx, row, writes, workspace } = await desktop(t);
  agent.status = 'running';
  await assert.rejects(apply(), /权限/);
  agent.status = 'idle';
  ctx.workingDirectory.host = () => ({ id: 'remote', cwd: workspace.root });
  await assert.rejects(apply(), /权限/);
  ctx.workingDirectory.host = () => undefined;
  ctx.workingDirectory.get = () => workspace.root + '-other';
  await assert.rejects(apply(), /权限/);
  row.sessionIds = ['chat'];
  await assert.rejects(apply(), /不属于/);
  assert.deepEqual(writes, []);
});

test('Desktop rechecks the session environment and default policy after async host changes', async t => {
  const { apply, base, session, writes } = await desktop(t);
  session.seq++;
  session.readEvents = async () => {
    base.mode = 'read-only';
    return [];
  };
  await assert.rejects(apply(), /权限/);
  base.mode = 'workspace-write';
  session.seq++;
  session.readEvents = async () => [{ type: 'environment/change', data: { id: 'other' } }];
  await assert.rejects(apply(), /会话记录的环境/);
  assert.deepEqual(writes, []);
});

test('legacy Desktop requires a registered directory and a matching initial session cwd', async t => {
  const { ctx, workspace, row, host, session, scoped } = await desktop(t);
  delete ctx.workspaceRegistry.environments;
  delete row.defaultEnvironmentId;
  row.path = workspace.root;
  const legacy = resolveWorkspace(ctx.workspaceRegistry, row);
  assert.equal(await host(legacy).authorize(), scoped);
  session.header.cwd = workspace.root + '-other';
  assert.equal(await host(legacy).authorize(), null);
  session.header.cwd = workspace.root;
  row.path = tmpdir();
  await assert.rejects(host(legacy).authorize(), /工作区环境或目录已变化|工作目录/);
});
