import { physicalDirectory } from './host-workspace.js';
import { randomUUID } from 'node:crypto';
import { link, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { candidateFiles, contains, digest, git, localPath, ProjectError, readProjectFile, replaceDocument, safePath } from './workspace.js';

const tokenPattern = /^[a-f0-9]{64}$/;
const artifactLimit = 16 * 1024 * 1024;

export function text(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new ProjectError(`请填写有效的${label}（最多 ${limit} 字）。`);
  }
  return value.trim();
}

/** Files beneath .yansu are written once. A concurrent copy of the same record may win. */
async function preserve(root, directory, name, bytes) {
  const relative = `.yansu/${directory}`;
  await safePath(root, relative);
  await mkdir(join(root, relative), { recursive: true, mode: 0o700 });
  const folder = await safePath(root, relative);
  const temp = join(folder, randomUUID() + '.tmp');
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await link(temp, join(folder, name)).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  } finally {
    await rm(temp, { force: true });
  }
}

export async function readReceipt(root, type, key) {
  if (!tokenPattern.test(key ?? '')) return null;
  const saved = await readProjectFile(root, `.yansu/${type}/${key}.json`, { limit: 512 * 1024 });
  if (saved === null) return null;
  return JSON.parse(saved);
}

export async function recordReceipt(root, type, key, value) {
  if (!tokenPattern.test(key ?? '')) throw new ProjectError('记录标识无效。');
  await preserve(root, type, `${key}.json`, JSON.stringify(value, null, 2) + '\n');
  return readReceipt(root, type, key);
}


export async function recordHandoff(root, key, sessionId) {
  const id = digest(key);
  const type = 'handoffs';
  const relative = '.yansu/' + type + '/' + id + '.json';
  const value = { sessionId, at: new Date().toISOString() };
  const saved = await readProjectFile(root, relative);
  if (saved === null) return recordReceipt(root, type, id, value);
  if (JSON.parse(saved).sessionId !== sessionId) {
    await replaceDocument(root, relative, saved, JSON.stringify(value) + '\n');
  }
  return value;
}

export async function recentDeliveries(root) {
  const path = '.yansu/deliveries';
  const folder = await safePath(root, path);
  if (!folder) return [];
  const names = (await readdir(folder, { withFileTypes: true })).filter(entry =>
    entry.isFile() && tokenPattern.test(entry.name.replace(/\.json$/, '')) && entry.name.endsWith('.json'));
  const entries = await Promise.all(names.map(async entry => ({
    key: entry.name.slice(0, -5), modified: (await stat(join(folder, entry.name))).mtimeMs,
  })));
  entries.sort((a, b) => b.modified - a.modified || a.key.localeCompare(b.key));
  return (await Promise.all(entries.slice(0, 30).map(async ({ key }) => {
    const record = await readReceipt(root, 'deliveries', key);
    return record && { key, title: record.title, at: record.at, actor: record.actor, prd: record.contract?.version };
  }))).filter(Boolean);
}
export function evidenceProblems(record) {
  if (!record) return ['等待验收记录。'];
  const problems = [];
  if (record.test !== 'PASS' || !record.evidence) problems.push('验证缺少通过结果和证据。');
  if (record.verdict !== 'PASS') problems.push('审核结论须为 PASS。');
  if (record.issues !== 0) problems.push('未关闭的 P0/P1 问题必须为 0。');
  return problems;
}

/** Resolve an actual foreground Bash tool call and its result from the Harness session. */
export function commandEvidence(session, { callId, command } = {}, since, root, matchOutput) {
  if (!Number.isSafeInteger(session?.seq) || typeof session.eventAt !== 'function' ||
      !callId && !command || callId && (typeof callId !== 'string' || callId.length > 200)) {
    throw new ProjectError('请选择 Harness 会话中的前台测试命令。');
  }
  const results = new Map();
  for (let seq = session.seq - 1; seq >= Math.max(since, session.seq - 2000); seq--) {
    const event = session.eventAt(seq);
    const message = event?.data?.message;
    const resultId = message?.toolCallId;
    if (event?.type === 'tool/result' && typeof resultId === 'string' && !results.has(resultId)) {
      results.set(resultId, event);
    }
    if (event?.type !== 'tool/call' || event.data.name !== 'bash') continue;
    let args = event.data.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { continue; }
    }
    if (callId && event.data.callId !== callId || command && args?.command?.trim() !== command) continue;
    const result = results.get(event.data.callId);
    const output = result?.data.message;
    const cwd = result?.data.meta?.cwd;
    if (args?.run_in_background || !output || output.isError ||
        typeof cwd !== 'string' || !contains(root, physicalDirectory(cwd))) break;
    const rendered = output.content?.filter(item => item.type === 'text').map(item => item.text).join('\n');
    if (typeof rendered !== 'string' || !rendered ||
        /^(?:started background job |\[still running after |\[timed out after |\[stopped: |\[killed by signal: |\[sandbox:)/m.test(rendered)) break;
    const exitCode = Number(/\[exit code: (-?\d+)\]\s*$/.exec(rendered)?.[1] ?? 0);
    if (!Number.isSafeInteger(exitCode) || /\[exit code: (?!-?\d+\])/.test(rendered)) break;
    return { command: text(args?.command, 1500, '验证命令'), exitCode, sessionId: session.id,
      callId: event.data.callId, seq: result.seq, ...(matchOutput ? { matched: matchOutput(rendered) } : {}) };
  }
  throw new ProjectError('找不到此候选版本的前台测试结果。请用 Harness 执行已登记的测试后重新提交。', 409);
}

const ignoredFolders = ['.yansu', '.git', 'node_modules', '.venv', '__pycache__'];

export async function candidateSnapshot(root, { hasGit, scopes = [], excluded = [], signal } = {}) {
  const exclude = [...new Set([...ignoredFolders, ...excluded])];
  if (!hasGit) {
    const files = await candidateFiles(root, scopes, exclude, signal, false, { workspace: true });
    return { head: null, files, digest: digest(files) };
  }
  const head = (await git(root, ['rev-parse', '--verify', 'HEAD'], signal).catch(error => {
    if (signal?.aborted || error.code !== 128) throw error;
    return '';
  })).trim() || null;
  const status = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=none'], signal);
  const local = status.split('\0').filter(Boolean).map(row => row.slice(3))
    .filter(path => localPath(path) && !exclude.some(prefix => path === prefix || path.startsWith(prefix + '/')));
  const files = await candidateFiles(root, [...new Set([...scopes, ...local])], exclude, signal, true);
  return { head, files, digest: digest([head, files]) };
}

export async function saveArtifact(root, path) {
  if (!localPath(path) || path.split('/').some(part => part.startsWith('.'))) {
    throw new ProjectError('请填写工作区内可见的成果文件相对路径。');
  }
  const bytes = await readProjectFile(root, path, { binary: true, limit: artifactLimit });
  if (bytes === null) throw new ProjectError(`找不到成果文件 ${path}。`, 409);
  return saveArtifactBytes(root, path, bytes);
}

export async function saveArtifactBytes(root, path, bytes) {
  const hash = digest(bytes);
  await preserve(root, 'artifacts', hash, bytes);
  return { path, size: bytes.length, hash, archived: true };
}

export async function readSavedArtifact(root, artifact) {
  if (!tokenPattern.test(artifact.hash)) throw new ProjectError('成果校验值无效。', 409);
  const source = artifact.archived ? `.yansu/artifacts/${artifact.hash}` : artifact.path;
  const bytes = await readProjectFile(root, source, { binary: true, limit: artifactLimit });
  if (bytes === null || digest(bytes) !== artifact.hash) throw new ProjectError('找不到与交付记录匹配的成果文件。', 409);
  return bytes;
}
