import { dirname, isAbsolute, join } from 'node:path';
import { lstat } from 'node:fs/promises';
import { assertSessionEnvironment, assertWorkspaceCurrent } from './host-workspace.js';
import { contains, digest, localPath, ProjectError, readProjectFile, safePath } from './workspace.js';

const writableMode = mode => mode === 'workspace-write' || mode === 'danger-full-access';
const covers = (policy, root) => policy?.mode === 'danger-full-access' ||
  (policy?.mode === 'workspace-write' && [policy.workspaceRoot, ...policy.additionalWritableRoots ?? []]
    .some(path => typeof path === 'string' && isAbsolute(path) && contains(path, root)));

// Only reuse a session we created in this plugin instance, never a chat selected by the client.
export function createWorkHost(ctx) {
  const sessions = new Map();
  return workspace => writableHost(ctx, workspace, sessions);
}

export function writableHost(ctx, workspace, sessions) {
  const fs = ctx.get('fs');
  const sandbox = ctx.get('sandboxPolicy');
  if (!writableMode(fs?.sandboxMode) || !fs.writeText || !fs.resolve || !fs.stat || !sandbox?.resolve) return null;
  const policy = sandbox.resolve();
  if (!writableMode(policy?.mode)) return null;
  if (covers(policy, workspace.root)) {
    return { fs, authorize() {
      const current = sandbox.resolve();
      return writableMode(fs.sandboxMode) && covers(current, workspace.root) ? current : null;
    } };
  }
  // Desktop's agentless root is its profile. Resolve the project's own policy
  // only after approval, without changing modes or registering writable roots.
  if (!sessions || !workspace.id || !workspace.binding || !ctx.sessionController?.create ||
      !ctx.agents?.get || !ctx.workingDirectory?.get || !ctx.workspaceRegistry ||
      (!workspace.environmentId && ctx.workspaceRegistry.environments !== undefined)) return null;
  return { fs, authorize: () => sessionPolicy(ctx, workspace, sessions, fs, sandbox) };
}

async function sessionPolicy(ctx, workspace, sessions, fs, sandbox) {
  const registry = ctx.workspaceRegistry;
  const permitted = () => writableMode(fs.sandboxMode) && sandbox.resolve()?.mode === 'workspace-write';
  if (!permitted()) return null;
  let id = sessions.get(workspace.binding);
  if (!id) {
    assertWorkspaceCurrent(registry, workspace);
    const created = await ctx.sessionController.create({ workspaceId: workspace.id });
    id = created.sessionId;
    if (!id) return null;
    sessions.set(workspace.binding, id);
  }
  const session = ctx.agents.get(id)?.session;
  if (!session || registry.archivedSessionIds?.includes(id)) {
    sessions.delete(workspace.binding);
    return null;
  }
  if (session.id !== id || session.header?.cwd !== workspace.root) return null;
  await assertSessionEnvironment(workspace, session, true);
  assertWorkspaceCurrent(registry, workspace, id);
  const agent = ctx.agents.get(id);
  if (agent?.session !== session || agent.status === 'running' || registry.archivedSessionIds?.includes(id) ||
      ctx.workingDirectory.get(session) !== workspace.root || ctx.workingDirectory.host?.(session) || !permitted()) return null;
  const policy = sandbox.resolve({ session });
  return policy?.sessionId === id && policy.workspaceRoot === workspace.root &&
    policy.mode === 'workspace-write' ? policy : null;
}

export async function projectText(root, path, allowNew = false) {
  if (!localPath(path) || path.split('/').some(part => part.startsWith('.')) ||
      !/\.(md|txt|log|csv|json|js|ts|mjs|jsx|tsx|py|java|go|rs|c|cpp|h|rb|vue|css|html|sql|xml|yml|yaml|sh|kt|swift)$/i.test(path)) {
    throw new ProjectError('请填写工作区内的单个文本文件相对路径，不支持隐藏目录、通配符或上级目录。');
  }
  const dir = dirname(path);
  if (dir !== '.') {
    const parent = await safePath(root, dir);
    if (!parent || !(await lstat(parent)).isDirectory()) throw new ProjectError('请选择已有的项目目录。');
  }
  const stat = await lstat(join(root, path)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new ProjectError('仅支持普通文件，不允许链接或目录。');
  const bytes = await readProjectFile(root, path, { binary: true, limit: 16000 });
  if (!bytes && !allowNew) throw new ProjectError('参考文件不存在，请核对路径。');
  const content = bytes?.toString('utf8') ?? null;
  if (bytes && (!Buffer.from(content).equals(bytes) || content.includes('\0'))) throw new ProjectError('参考文件须为 UTF-8 文本。');
  return { path, content, fingerprint: digest([path, content]) };
}

export async function applyProposal(host, workspace, item, input, check) {
  const round = item.rounds.at(-1);
  const source = round.source;
  const content = round.result?.content;
  if (!host || item.kind !== 'free' || !item.write || !source || !content ||
    input.path !== source.path || input.content !== content || input.before !== source.content) {
    throw new ProjectError('请核对宿主权限与本轮改动预览。', 409);
  }
  const { fs } = host;
  const target = await fs.resolve(source.path, { cwd: workspace.root });
  if (target.displayPath !== join(workspace.root, source.path)) throw new ProjectError('宿主目标与确认的文件不匹配。', 409);
  const stat = await fs.stat(target);
  const current = await projectText(workspace.root, source.path, true);
  if (current.fingerprint !== source.fingerprint || Boolean(stat) !== (current.content !== null) || (stat && !stat.version)) {
    throw new ProjectError('文件已变化，请重新生成并核对改动。', 409);
  }
  const intent = stat ? { kind: 'replaceIfVersion', version: stat.version } : { kind: 'createIfAbsent' };
  check(workspace);
  try {
    const policy = await host.authorize();
    check(workspace);
    if (!policy) throw new ProjectError('当前工作区未获宿主写入权限，请检查会话与沙箱设置。', 409);
    await fs.writeText(target, content, intent, undefined, policy);
  } catch (error) {
    if (error instanceof ProjectError) throw error;
    throw new ProjectError('宿主未能完成写入，请检查文件状态及沙箱权限后重新核对。', 409);
  }
  const after = await projectText(workspace.root, source.path);
  if (after.content !== content) throw new ProjectError('写入后文件内容不匹配，请核对工作区，不能确认完成。', 409);
  return { path: source.path, operation: stat ? '更新' : '新建', fingerprint: after.fingerprint, at: Date.now() };
}
