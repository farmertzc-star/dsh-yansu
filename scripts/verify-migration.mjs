// Input is the disposable directory printed by capture-workflow, never a live DSH_HOME.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { digest } from '../lib/workspace.js';

const { YANSU_DSH_BIN: binary, YANSU_PACKAGE: pkg, YANSU_PLAYWRIGHT_MODULE: playwright } = process.env;
const { chromium } = await import(playwright ? pathToFileURL(playwright).href : 'playwright');
const fixture = await realpath(process.argv[2]);
assert.match(basename(fixture), /^yansu-capture-[a-zA-Z0-9]+$/);
const source = join(fixture, 'harness');
const original = join(source, 'storages/workspace.json');
const before = await readFile(original, 'utf8');
const old = JSON.parse(before);
assert.equal(old.unit.version, 2);
const project = join(fixture, '订单导出示例');
const defaults = join(fixture, 'deepseek-harness/default-workspace');
const rows = Object.entries(old.tables.workspaces);
assert.deepEqual(rows.map(([, row]) => row.path).sort(), [defaults, project].sort());
for (const path of [defaults, project]) assert.equal(await realpath(path), path);
const id = rows.find(([, row]) => row.path === project)[0];
const other = old.global.defaultWorkspaceId;
const ledger = join(project, '.yansu/delivery.json');
const initial = await readFile(ledger, 'utf8');
assert.equal(JSON.parse(initial).versions.find(row => row.id === 'v1').rounds.length, 3);
const scratch = await realpath(await mkdtemp(join(tmpdir(), 'yansu-migration-')));
console.log('Migration scratch', scratch);
const home = join(scratch, 'harness');
const env = { ...process.env, HOME: scratch, DSH_HOME: home, DSH_TELEMETRY_MODE: 'DISABLED' };
const run = (...args) => execFileSync(binary, args, { env, encoding: 'utf8' });
assert.equal(run('--version').trim(), '0.4.0-rc.1');
const stores = join(home, 'storages');
const file = join(stores, 'workspace.json');
const schedule = join(stores, 'schedule.json');
await mkdir(stores, { recursive: true });
await cp(join(source, 'sessions'), join(home, 'sessions'), { recursive: true });
await writeFile(file, before);
const task = { record: { id: 'isolated', title: 'Migration probe', kind: 'at', prompt: 'fixture',
  scheduledAt: '2099-01-01T00:00:00.000Z' }, target: { kind: 'new', create: { cwd: project } } };
await writeFile(schedule, JSON.stringify({ unit: { name: 'schedule', version: 2 }, global: null, tables: { tasks: { isolated: task } } }));
run('--profile', 'probe', '--from-default-profile', 'web', '--dump-config');
run('plugin', '--profile', 'probe', 'add', await realpath(pkg), '--offline', '--ignore-scripts', '--store-dir', join(scratch, 'pnpm'));
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const browser = await chromium.launch({ channel: process.env.YANSU_CHROME_CHANNEL ?? 'chrome' });

async function boot(check) {
  const child = spawn(binary, ['--profile', 'probe', '--host', '127.0.0.1', '--port', '0', '--no-open'],
    { env, cwd: scratch, stdio: ['ignore', 'pipe', 'pipe'] });
  const context = await browser.newContext();
  let output = '';
  try {
    const url = await new Promise((resolve, reject) => {
      const fail = () => reject(new Error(output.replace(/token=\S+/g, 'token=…').slice(-1200)));
      const timer = setTimeout(fail, 30000);
      child.once('exit', () => { clearTimeout(timer); fail(); });
      child.stderr.on('data', part => { output += part; });
      child.stdout.on('data', part => {
        output += part;
        const address = /^dsh web:\s+(https?:\/\/\S+)/m.exec(output)?.[1];
        if (address) { clearTimeout(timer); resolve(address); }
      });
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await check(async (params, status = 200, data) => {
      const response = await context.request.fetch(new URL('/yansu/api', url).href, { params, data, method: data ? 'POST' : 'GET' });
      assert.equal(response.status(), status, (await response.text()).slice(0, 200));
      return response.json();
    });
  } finally {
    await context.close();
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit');
      child.kill();
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      await done;
      clearTimeout(timer);
    }
  }
}

try {
  let binding;
  await boot(async api => {
    const list = await api({ action: 'workspaces' });
    const current = await json(file);
    assert.equal(current.unit.version, 3);
    assert.deepEqual(current.global, old.global);
    assert.equal(Object.keys(current.tables.environments).length, rows.length);
    for (const [key, row] of rows) {
      const next = current.tables.workspaces[key];
      assert.equal(next.title, row.title);
      assert.deepEqual(next.sessionIds, row.sessionIds);
      assert.deepEqual(list.find(item => item.id === key).sessionIds, row.sessionIds);
      assert.deepEqual(current.tables.environments[next.defaultEnvironmentId].resources, [{ kind: 'dir', path: row.path }]);
    }
    const jobs = await json(schedule);
    assert.equal(jobs.unit.version, 3);
    assert.deepEqual(jobs.tables.tasks.isolated.target.create.destination, { kind: 'workspace', workspaceId: id });
    binding = list.find(row => row.id === id).binding;
    const report = await api({ action: 'report', workspace: id, version: 'v1', binding });
    assert.match(report.markdown, /第 3 轮验收/);
    assert.match(report.markdown, /returns CSV header/);
    console.log('v2 -> v3, scheduled destination, old report PASS', rows.length, 'workspaces', list.flatMap(row => row.sessionIds).length, 'sessions');
  });
  const migrated = await json(file);
  const jobs = await json(schedule);
  await boot(async api => {
    await api({ action: 'versionDelivery', workspace: id, binding });
    assert.deepEqual(await json(file), migrated);
    assert.deepEqual(await json(schedule), jobs);
    console.log('Restart PASS');
  });
  // Model supported resource edits and account moves in the stopped, disposable JSON store.
  const probe = structuredClone(migrated);
  const { workspaces, environments } = probe.tables;
  const resources = environments[workspaces[id].defaultEnvironmentId].resources;
  resources.push({ kind: 'dir', path: defaults });
  await writeFile(file, JSON.stringify(probe));
  await boot(async api => {
    const error = await api({ action: 'versionDelivery', workspace: id }, 409);
    assert.match(error.error, /单目录/);
    await api({ action: 'report', workspace: id, version: 'v1' }, 409);
    await api({ action: 'deliveryEdit', workspace: id, binding }, 409, { action: 'create', revision: 0, title: 'blocked', source: 'blocked' });
    console.log('Multi-directory read, write and report refused PASS');
  });
  resources.pop();
  const empty = join(scratch, 'replacement');
  await mkdir(empty);
  resources[0].path = empty;
  await writeFile(file, JSON.stringify(probe));
  await boot(async api => {
    const current = (await api({ action: 'workspaces' })).find(row => row.id === id);
    assert.ok(current.binding && current.binding !== binding);
    const stale = await api({ action: 'deliveryEdit', workspace: id, binding }, 409,
      { action: 'create', revision: 0, title: 'blocked', source: 'blocked' });
    assert.match(stale.error, /目录已变化/);
    await api({ action: 'session', workspace: id, session: workspaces[id].sessionIds[0] }, 409);
    assert.deepEqual(await readdir(empty), []);
    console.log('Changed root refused stale edit and old session, replacement empty PASS');
  });
  resources[0].path = project;
  const moved = workspaces[id].sessionIds.shift();
  workspaces[other].sessionIds.push(moved);
  await writeFile(file, JSON.stringify(probe));
  await boot(async api => {
    await api({ action: 'session', workspace: id, session: moved }, 409);
    await api({ action: 'session', workspace: other, session: moved }, 409);
    console.log('Reassigned session rejected at both workspaces PASS');
  });
  resources[0].path = defaults;
  await writeFile(file, JSON.stringify(probe));
  await boot(async api => {
    for (const workspace of [id, other]) {
      const error = await api({ action: 'versionDelivery', workspace }, 409);
      assert.match(error.error, /共享/);
    }
    console.log('Duplicate main directory refused PASS');
  });
  await writeFile(file, JSON.stringify(migrated));
  assert.equal(await readFile(original, 'utf8'), before);
  assert.equal(await readFile(ledger, 'utf8'), initial);
  console.log('Original workspace and ledger unchanged', digest(before), digest(initial));
} finally {
  await browser.close();
}
