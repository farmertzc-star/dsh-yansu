import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { contains, digest, ProjectError } from './workspace.js';

const validId = id => typeof id === 'string' && id.trim() !== '';
function requireState(ok, message) {
  if (!ok) throw new ProjectError(message, 409);
}

// Harness stores canonical absolute paths. Never follow a replacement symlink
// or recreate a deleted project when writing its first .yansu file.
export function physicalDirectory(path) {
  requireState(typeof path === 'string' && isAbsolute(path), '工作目录无效。');
  try {
    const physical = realpathSync.native(path);
    if (physical === resolve(path) && statSync(physical).isDirectory()) return physical;
  } catch { /* report an unavailable workspace without leaking local paths */ }
  throw new ProjectError('工作目录不存在或实际路径已变化，请重新登记。', 409);
}

function mainRoot(registry, workspace) {
  const store = registry.environments;
  if (store === undefined && workspace.defaultEnvironmentId === undefined) return workspace.path;
  const id = workspace.defaultEnvironmentId;
  requireState(validId(id) && typeof store?.mainDirectory === 'function' && typeof store.get === 'function',
    '当前 Harness 工作区环境不可用。');
  const environment = store.get(id);
  requireState(environment && environment.id === id, '当前 Harness 工作区环境不存在或标识不一致。');
  const resources = environment.resources;
  requireState(Array.isArray(resources) && resources.length === 1 && resources[0]?.kind === 'dir',
    '研序目前仅支持单目录交付，请建立独立的单目录工作区。');
  const root = store.mainDirectory(id);
  requireState(root === resources[0].path, '工作区主目录已变化，请刷新重试。');
  return root;
}

export function resolveWorkspace(registry, workspace, expectedId = workspace?.id) {
  if (!workspace) throw new ProjectError('请先选择已注册的 DSH 工作区。', 404);
  const { id, title, sessionIds, defaultEnvironmentId: environmentId } = workspace;
  requireState(validId(id) && id === expectedId && Array.isArray(sessionIds), '工作区标识或会话列表无效。');
  const root = physicalDirectory(mainRoot(registry, workspace));
  // In 0.4 several IDs may own the same main directory. .yansu is local to that directory.
  if (environmentId !== undefined) {
    const shared = registry.list().some(other => {
      if (other.id === id) return false;
      const path = registry.environments.get(other.defaultEnvironmentId)?.resources?.[0]?.path;
      return typeof path === 'string' && isAbsolute(path) && resolve(path) === root;
    });
    requireState(!shared, '多个工作区共享同一主目录，无法隔离研序交付记录。请保留一个单目录工作区。');
  }
  return { id, title, sessionIds: [...sessionIds], root, environmentId, binding: digest([id, environmentId, root]) };
}

export function assertBinding(workspace, binding) {
  requireState(binding === workspace.binding, '工作区环境或目录已变化，请刷新后重试。');
}

function ownerOf(registry, sessionId) {
  requireState(validId(sessionId), '会话标识无效。');
  const owners = registry.list().filter(item => item.sessionIds.includes(sessionId));
  requireState(owners.length <= 1, '会话工作区归属不明确。');
  const owner = owners[0];
  if (typeof registry.resolveBySession === 'function') {
    requireState(registry.resolveBySession(sessionId)?.id === owner?.id, '会话工作区归属不一致。');
  }
  return owner;
}

export function assertWorkspaceCurrent(registry, snapshot, sessionId) {
  const row = registry.get(snapshot.id);
  const current = resolveWorkspace(registry, row, snapshot.id);
  assertBinding(current, snapshot.binding);
  if (sessionId !== undefined) {
    requireState(ownerOf(registry, sessionId)?.id === current.id && current.sessionIds.includes(sessionId),
      '该会话不属于当前研序工作区。');
    if (current.environmentId && typeof row.getSessionHeaders === 'function') {
      const header = row.getSessionHeaders().find(item => item.id === sessionId);
      requireState(header?.cwd === current.root, '会话初始目录与工作区不一致，请使用新会话。');
    }
  }
  return current;
}

// A moved Session keeps following the last environment in its own log.
// Read only the unseen suffix. At turn/start the first pre-step may still be pending.
const followed = new WeakMap();
export async function assertSessionEnvironment(workspace, session, starting = false) {
  if (!workspace.environmentId) return;
  requireState(session.header?.cwd === workspace.root, '会话初始目录与工作区不一致，请使用新会话。');
  requireState(typeof session.readEvents === 'function' && Number.isSafeInteger(session.seq), '无法读取会话环境。');
  let state = followed.get(session);
  while (!state || state.seq !== session.seq) {
    const seq = session.seq;
    const events = await session.readEvents(state?.seq ?? 0, seq);
    const change = events.findLast(event => event.type === 'environment/change');
    if (change) requireState(validId(change.data?.id), '会话环境标识无效。');
    state = { seq, id: change?.data.id ?? state?.id };
    followed.set(session, state);
  }
  requireState(state.id === workspace.environmentId || (starting && state.id === undefined),
    '会话记录的环境与当前工作区不一致，请使用新会话。');
}

export async function resolveSessionWorkspace(registry, sessionId, path) {
  const cwd = physicalDirectory(path);
  const owner = ownerOf(registry, sessionId);
  if (owner) {
    const workspace = resolveWorkspace(registry, owner);
    requireState(contains(workspace.root, cwd), '当前会话目录不在所属工作区内。');
    return workspace;
  }
  const list = registry.list();
  requireState(registry.environments === undefined && !list.some(item => item.defaultEnvironmentId !== undefined),
    '当前会话尚未加入 DSH 工作区。');
  // Only legacy, ungrouped Sessions may fall back to the deepest matching root.
  const matches = list.filter(item => typeof item.path === 'string' && isAbsolute(item.path) && contains(item.path, cwd))
    .sort((a, b) => resolve(b.path).length - resolve(a.path).length);
  requireState(matches.length, '当前目录未注册为 DSH 工作区。');
  requireState(!matches[1] || resolve(matches[1].path) !== resolve(matches[0].path), '当前目录的工作区归属不明确。');
  return resolveWorkspace(registry, matches[0]);
}
