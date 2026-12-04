import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';

import { verifyAutomatic } from './verify-automatic-delivery.mjs';

const { chromium } = await import(process.env.YANSU_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.YANSU_PLAYWRIGHT_MODULE).href : 'playwright');

const repo = fileURLToPath(new URL('../', import.meta.url));
const binary = process.env.YANSU_DSH_BIN ?? (process.platform === 'darwin'
  ? '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' : 'dsh');
const scratch = await realpath(await mkdtemp(resolve(tmpdir(), 'yansu-capture-')));
const screenshots = resolve(scratch, 'screenshots');
const env = { ...process.env, DSH_HOME: resolve(scratch, 'harness'), DSH_TELEMETRY_MODE: 'DISABLED', DSH_PERMISSION_MODE: 'read-only' };
let child;
let browser;
try {
  const run = (command, args) => execFileSync(command, args, { cwd: repo, env, encoding: 'utf8' });
  await mkdir(screenshots);
  const [packed] = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--pack-destination', scratch, '--cache', resolve(scratch, 'npm-cache'), '--json']));
  run(binary, ['--profile', 'captures', '--from-default-profile', 'web', '--dump-config']);
  run(binary, [
    'plugin', '--profile', 'captures', 'add', resolve(scratch, packed.filename),
    '--offline', '--ignore-scripts', '--store-dir', resolve(scratch, 'pnpm'),
  ]);
  child = spawn(binary, ['--profile', 'captures', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const origin = await new Promise((done, reject) => {
    let buffer = '';
    const timeout = setTimeout(() => reject(new Error('Harness startup timeout')), 10000);
    child.stdout.on('data', data => {
      buffer += data.toString();
      const url = /^dsh web:\s+(https?:\/\/\S+)/m.exec(buffer)?.[1];
      if (url) { clearTimeout(timeout); done(url); }
    });
    child.on('exit', code => { clearTimeout(timeout); reject(new Error('Harness exited with status ' + code)); });
  });
  browser = await chromium.launch({ channel: process.env.YANSU_CHROME_CHANNEL ?? 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1472, height: 1000 }, locale: 'zh-CN', deviceScaleFactor: 1 });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => console.log('Page error: ' + error.message));
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const previewNotice = page.getByText('继续', { exact: true });
  try {
    await previewNotice.waitFor({ state: 'visible', timeout: 4500 });
    await previewNotice.click();
    await previewNotice.waitFor({ state: 'hidden' });
  } catch (error) {
    if (await previewNotice.isVisible()) throw error;
  }
  const loginNotice = page.getByText('开始使用', { exact: true });
  try {
    await loginNotice.waitFor({ state: 'visible', timeout: 4500 });
    const closeLogin = loginNotice.locator('..').getByRole('button').first();
    if (await closeLogin.count()) await closeLogin.click();
    else await page.getByRole('button', { name: '关闭', exact: true }).first().click();
    await loginNotice.waitFor({ state: 'hidden' });
  } catch (error) {
    if (await loginNotice.isVisible()) throw error;
  }
  await page.getByRole('button', { name: '研序', exact: true }).click();
  await page.getByRole('heading', { name: '研序', exact: true }).waitFor();
  const screenshot = name => page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
  const project = resolve(scratch, '订单导出示例');
  await cp(resolve(repo, 'examples/order-export'), project, { recursive: true });
  const originalPrd = await readFile(resolve(project, 'docs/PRD.md'), 'utf8');
  const originalTasks = await readFile(resolve(project, 'docs/TASKS.md'), 'utf8');
  const originalDesign = await readFile(resolve(project, 'docs/DESIGN.md'), 'utf8');
  await rm(resolve(project, 'docs/PRD.md'));
  await rm(resolve(project, 'docs/TASKS.md'));
  await rm(resolve(project, 'docs/DESIGN.md'));
  const y = page.locator('.ys-content');
  const buttons = (name, scope = y) => scope.getByRole('button', { name, exact: true });
  const show = (name, scope = y) => buttons(name, scope).first().click();
  if (!await y.getByRole('heading', { name: '添加工作区', exact: true }).isVisible()) {
    await y.getByRole('combobox').first().selectOption('__yansu_add_workspace__');
  }
  const form = page.getByRole('textbox', { name: '本机目录' });
  await form.fill(project);
  await page.getByRole('button', { name: '添加目录', exact: true }).click();
  await y.getByRole('heading', { name: '启动交付', exact: true }).waitFor();
  await buttons('导入需求资料').waitFor();
  await screenshot('requirements-intake');

  await show('导入需求资料');
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: '导入 PRD', exact: true }).waitFor();
  await dialog.locator('input[type=file]').setInputFiles(['export-rules.md', 'download-policy.md'].map(name => resolve(project, 'requirements', name)));
  await screenshot('prd-import');
  await show('关闭', dialog);

  await writeFile(resolve(project, 'docs/PRD.md'), originalPrd);
  await show('刷新');
  await y.getByRole('button', { name: '审阅并确认 PRD', exact: true }).waitFor();
  await show('审阅并确认 PRD');
  dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '确认人' }).fill('林岚 · 产品负责人');
  await show('确认当前 PRD', dialog);
  await dialog.getByText('PRD 已确认', { exact: true }).waitFor();
  await show('关闭', dialog);
  await writeFile(resolve(project, 'docs/DESIGN.md'), originalDesign.replaceAll('状态：APPROVED', '状态：DRAFT'));
  await show('刷新');
  await show('审阅并确认设计');
  dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '确认人' }).fill('陈明 · 技术负责人');
  await screenshot('architecture-design');
  await show('确认此设计', dialog);
  await dialog.getByText('已确认 · 陈明 · 技术负责人').first().waitFor();
  await show('确认此设计', dialog);
  await dialog.getByText('已确认 · 陈明 · 技术负责人').nth(1).waitFor();
  await show('关闭', dialog);

  await show('启动交付');
  await buttons('按此 PRD 一键交付').waitFor();
  await screenshot('one-click-delivery');
  await show('收起启动交付');

  await show('编排任务');
  dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: '编排任务', exact: true }).waitFor();
  await screenshot('task-planning');
  await show('关闭', dialog);

  await writeFile(resolve(project, 'docs/TASKS.md'),
    originalTasks.replace('状态：TODO', '状态：REVIEW').replace('负责人：待分配', '负责人：Agent · 实施'));
  const { openProject, checkReview, prepareReviewRecord } = await import('../lib/flow.js');
  const taskId = 'TASK-001';
  const model = await openProject(project);
  const review = await checkReview(model, { taskId });
  if (!review.canReview) throw new Error(review.problems.join(' '));
  const testOutput = execFileSync(process.execPath, ['--test'], { cwd: project, encoding: 'utf8' });
  if (!/# pass 3/.test(testOutput)) throw new Error('Example tests did not pass');
  const proposal = await prepareReviewRecord(model, {
    taskId, expected: review.token, expectedReview: review.reviewToken,
    testResult: 'PASS', verdict: 'PASS', evidence: '样例 npm test，3 项通过（边界、非法日期和权限检查）。', openIssues: 0,
  }, 'QA-示例');
  await mkdir(resolve(project, 'docs/reviews'), { recursive: true });
  await writeFile(resolve(project, proposal.path), proposal.markdown);
  await show('刷新');
  await y.getByRole('button', { name: '检查验收', exact: true }).first().waitFor();
  await show('检查验收');
  dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: '结项负责人' }).fill('林岚 · 产品负责人');
  await screenshot('development-review');
  await show('确认结项并归档', dialog);
  await dialog.getByRole('heading', { name: '交付清单', exact: true }).waitFor();
  await screenshot('delivery-manifest');
  const [manifest] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: '下载交付清单' }).click(),
  ]);
  if (manifest.suggestedFilename() !== 'delivery.json') throw new Error('unexpected delivery manifest filename');
  const saved = JSON.parse(await readFile(await manifest.path(), 'utf8'));
  if (saved.contract.requirements.length !== 2 || saved.evidence.verdict !== 'PASS') throw new Error('invalid manifest');
  const [prdFile] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: '下载已确认 PRD' }).click(),
  ]);
  if (await readFile(await prdFile.path(), 'utf8') !== originalPrd) throw new Error('PRD snapshot changed');
  await show('关闭', dialog);
  await screenshot('workbench-overview');
  await verifyAutomatic(page, project);
  await cp(screenshots, resolve(repo, 'docs/images/workflow'), { recursive: true });
  console.log('通过实际 Harness 界面检查审批、结项和下载，并更新 8 张截图。');
} finally {
  await browser?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const finished = new Promise(done => child.once('exit', done));
    child.kill('SIGTERM');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 1500);
    await finished;
    clearTimeout(timeout);
  }
  await rm(scratch, { recursive: true, force: true });
}
