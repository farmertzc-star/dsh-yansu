import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { startLocalModel } from './verify-automatic-delivery.mjs';

const { chromium } = await import(process.env.YANSU_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.YANSU_PLAYWRIGHT_MODULE).href : 'playwright');
const repo = fileURLToPath(new URL('../', import.meta.url));
const desktop = process.env.YANSU_DESKTOP_APP;
const profile = desktop ? 'desktop' : 'captures';
const binary = desktop ? resolve(desktop, 'Contents/Resources/runtime/cli/bin/dsh') : process.env.YANSU_DSH_BIN ?? (process.platform === 'darwin'
  ? '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh' : 'dsh');
const scratch = await realpath(await mkdtemp(resolve(tmpdir(), 'yansu-capture-')));
const screenshots = resolve(scratch, 'screenshots');
const workspacePath = resolve(scratch, '订单导出示例');
const env = { ...process.env, HOME: resolve(scratch, 'home'), DSH_HOME: resolve(scratch, 'harness'), DSH_TELEMETRY_MODE: 'DISABLED',
  DSH_PERMISSION_MODE: 'workspace-write', YANSU_TEST_MODEL_KEY: 'local-test-only' };
const model = await startLocalModel();
let host;
let browser;
let verified = false;
const run = (command, args) => execFileSync(command, args, { cwd: repo, env, encoding: 'utf8' });
const plugin = (...args) => run(binary, ['plugin', '--profile', profile, ...args,
  ...(args[0] === 'add' ? ['--offline', '--ignore-scripts'] : []), '--store-dir', resolve(scratch, 'pnpm')]);
const profileRoot = resolve(env.DSH_HOME, 'profiles', profile);
const installed = async () => {
  const pkg = JSON.parse(await readFile(resolve(profileRoot, 'package.json'), 'utf8'));
  return Boolean(pkg.dependencies?.['dsh-yansu'] || pkg.dsh.profile.bundles.includes('dsh-yansu'));
};

try {
  await mkdir(screenshots);
  await mkdir(env.HOME);
  console.log('Harness', run(binary, ['--version']).trim());
  await cp(resolve(repo, 'examples/order-export'), workspacePath, { recursive: true });
  const prdPath = resolve(workspacePath, 'docs/PRD.md');
  const original = await readFile(prdPath, 'utf8');
  const pending = original.replace('状态：APPROVED\n- 来源：requirements/download-policy', '状态：待确认\n- 来源：requirements/download-policy') +
    '\n## 项目背景\n客户当前手工导出。\n\n## 待确认问题\n自动保存筛选器是否进入本版？\n';
  const upload = resolve(scratch, '订单导出 PRD.md');
  await writeFile(upload, pending);
  await rm(prdPath);
  await rm(resolve(workspacePath, 'docs/DESIGN.md'));
  await rm(resolve(workspacePath, 'docs/TASKS.md'));
  const packaged = process.env.YANSU_PACKAGE ? resolve(process.env.YANSU_PACKAGE)
    : resolve(scratch, JSON.parse(run('npm', ['pack', '--ignore-scripts', '--pack-destination', scratch,
      '--cache', resolve(scratch, 'npm-cache'), '--json']))[0].filename);
  if (!desktop) run(binary, ['--profile', profile, '--from-default-profile', 'web', '--dump-config']);
  else await mkdir(profileRoot, { recursive: true });
  const patch = desktop ? resolve(profileRoot, 'cordis.patch.yml') : resolve(scratch, 'local-model.yml');
  await writeFile(patch, `- id: workspace-controller
  config:
    documentsDirectory: ${JSON.stringify(scratch)}
- id: agent-default-model
  config:
    provider: yansu-local
    model: local-delivery
- id: llm-pi-ai
  config:
    providers:
      yansu-local:
        displayName: Local delivery fixture
        apiKeyEnv: YANSU_TEST_MODEL_KEY
        api: openai-completions
        baseURL: http://127.0.0.1:${model.port}/v1
        models:
          - id: local-delivery
            name: Local delivery fixture
            contextWindow: 32768
            maxTokens: 4096
`);
  const executable = desktop ? resolve(desktop, 'Contents/MacOS/DeepSeek Harness') : binary;
  const args = desktop ? ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--user-data-dir=' + resolve(scratch, 'electron')] : ['--profile', profile, '--patch', patch, '--host', '127.0.0.1', '--port', '0', '--no-open'];
  if (desktop) {
    // Only Electron can initialize the desktop profile. Wait for the isolated registry.
    host = spawn(executable, args, { cwd: scratch, env, stdio: 'ignore' });
    for (let i = 0; i < 150 && host.exitCode === null; i++) {
      const store = await readFile(resolve(env.DSH_HOME, 'storages/workspace.json'), 'utf8').catch(() => '');
      if (store.includes(scratch)) break;
      await new Promise(done => setTimeout(done, 200));
    }
    assert.ok((await readFile(resolve(env.DSH_HOME, 'storages/workspace.json'), 'utf8')).includes(scratch));
    await stopHost();
    console.log('Isolated Desktop initialized');
  }
  plugin('add', packaged);
  assert.ok(await installed());
  console.log('Installed', JSON.parse(await readFile(resolve(profileRoot, 'node_modules/dsh-yansu/package.json'))).version);
  host = spawn(executable, args, {
    cwd: scratch,
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const diagnostics = () => output.replace(/([?&]token=)[^\s]+/g, '$1[redacted]').slice(-4500);
  const origin = await new Promise((done, reject) => {
    const timeout = setTimeout(() => reject(new Error('Harness startup timeout: ' + diagnostics())), 30000);
    const listen = part => {
      output += part.toString();
      const url = (desktop ? /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/\S+)/ : /^dsh web:\s+(https?:\/\/\S+)/m).exec(output)?.[1];
      if (url) { clearTimeout(timeout); done(url); }
    };
    host.stdout.on('data', listen);
    host.stderr.on('data', listen);
    host.on('exit', code => { clearTimeout(timeout); reject(new Error('Harness exited with status ' + code + '\n' + diagnostics())); });
  });
  let page;
  if (desktop) {
    browser = await chromium.connectOverCDP(origin);
    const context = browser.contexts()[0];
    for (let i = 0; i < 150; i++) {
      const welcome = context.pages().find(item => item.url().endsWith('/welcome.html'));
      if (welcome) {
        await welcome.locator('#api-key').click();
        await Promise.all([welcome.waitForEvent('close', { timeout: 10000 }), welcome.locator('#skip-key').click()]);
      }
      page = context.pages().find(item => item.url().startsWith('dsh-app://app/'));
      if (page && await page.getByRole('button', { name: '研序', exact: true }).isVisible()) break;
      await new Promise(done => setTimeout(done, 200));
    }
    console.log('Desktop windows', context.pages().map(item => item.url().split('?')[0]));
    assert.ok(page, diagnostics());
    await page.setViewportSize({ width: 1472, height: 1080 });
  } else {
    browser = await chromium.launch({ channel: process.env.YANSU_CHROME_CHANNEL ?? 'chrome', headless: true });
    page = await browser.newPage({ viewport: { width: 1472, height: 1080 }, locale: 'zh-CN', deviceScaleFactor: 1 });
    const anonymous = await fetch(new URL('/yansu/api?action=workspaces', origin), { redirect: 'manual' });
    assert.ok([401, 403].includes(anonymous.status), '未登录请求应被拒绝，实际状态 ' + anonymous.status);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
  }
  page.setDefaultTimeout(35000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const heading = name => page.getByRole('heading', { name, exact: true });
  const stage = number => page.getByRole('navigation', { name: '交付阶段' }).getByRole('button').nth(number);
  async function checkPalette() {
    const steps = await page.locator('.ys-version-step').evaluateAll(nodes => nodes.map(step => {
      const marker = step.querySelector('.ys-stage-marker');
      const label = step.querySelector('small');
      return { tone: step.dataset.tone, selected: step.hasAttribute('aria-current'),
        check: !!marker.querySelector('svg'), fill: getComputedStyle(marker).backgroundColor,
        ink: getComputedStyle(marker).color, label: getComputedStyle(label).color,
        surface: getComputedStyle(step).backgroundColor, title: getComputedStyle(step.querySelector('strong')).color };
    }));
    const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).map(n => Number(n) / 255)
      .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
    const contrast = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    assert.equal(steps.length, 4);
    assert.equal(steps.filter(step => step.selected).length, 1);
    const selected = steps.find(step => step.selected);
    for (const step of steps) {
      assert.equal(step.check, step.tone === 'success');
      if (!step.selected) assert.ok(contrast(luminance(selected.surface), luminance(step.surface)) >= 3, JSON.stringify(step));
      assert.ok(contrast(luminance(step.title), luminance(step.surface)) >= 4.5, JSON.stringify(step));
      assert.ok(contrast(luminance(step.label), luminance(step.surface)) >= 4.5, JSON.stringify(step));
      assert.ok(contrast(luminance(step.ink), luminance(step.fill)) >= 4.5, JSON.stringify(step));
    }
    return steps;
  }
  const screenshot = name => page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled' });
  const dialog = page.getByRole('dialog');
  const previewNotice = page.getByText('继续', { exact: true });
  try {
    await previewNotice.waitFor({ state: 'visible', timeout: 3500 });
    await previewNotice.click();
    await previewNotice.waitFor({ state: 'hidden' });
  } catch (error) {
    if (await previewNotice.isVisible()) throw error;
  }
  const loginNotice = page.getByText('开始使用', { exact: true });
  try {
    await loginNotice.waitFor({ state: 'visible', timeout: 3500 });
    const closeLogin = loginNotice.locator('..').getByRole('button').first();
    if (await closeLogin.count()) await closeLogin.click();
    else await button('关闭').first().click();
    await loginNotice.waitFor({ state: 'hidden' });
  } catch (error) {
    if (await loginNotice.isVisible()) throw error;
  }
  try {
    await button('研序').click();
    await page.locator('.ys-version-header select:enabled').waitFor();
    if (!(await heading('添加工作区').isVisible())) {
      await page.getByRole('combobox', { name: '工作区' }).selectOption('__yansu_add_workspace__');
    }
    await page.getByRole('textbox', { name: '本机目录' }).fill(workspacePath);
    await button('添加目录').click();
    await heading('这次想做什么？').waitFor();
    const selectedWorkspace = page.getByRole('combobox', { name: '工作区' });
    await page.waitForFunction(select => select.selectedOptions[0]?.textContent === '订单导出示例', await selectedWorkspace.elementHandle());
    const workspaceId = await selectedWorkspace.inputValue();
    const rejected = await page.evaluate(async workspace => {
      const response = await fetch('/yansu/api?' + new URLSearchParams({ action: 'deliveryEdit', workspace, binding: 'stale' }),
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      return [response.status, (await response.json()).error];
    }, workspaceId);
    assert.equal(rejected[0], 409);
    assert.match(rejected[1], /目录已变化/);
    await button('新建需求').click();
    await dialog.locator('input[type=file]').setInputFiles(upload);
    assert.equal(await dialog.locator('input[type=file]').evaluate(el =>
      getComputedStyle(el, '::file-selector-button').borderRadius), '8px');
    const field = dialog.getByRole('textbox', { name: 'PRD 正文' });
    await page.waitForFunction(el => el.value.includes('REQ-002'), await field.elementHandle());
    if (!desktop) {
      const draft = await field.inputValue();
      await page.route(/\/yansu\/api\?action=versionDelivery&/, route => route.abort('internetdisconnected'), { times: 1 });
      await page.locator('.ys [role=alert]').first().waitFor();
      assert.equal(await field.inputValue(), draft);
      console.log('Draft retained after interrupted poll');
    }
    await screenshot('prd-import');
    await button('保存版本', dialog).click();
    await button('全选有建议的需求').waitFor();
    await checkPalette();
    await screenshot('requirements-intake');
    assert.equal(await button('准备方案与计划').count(), 0);
    assert.equal(await heading('项目背景').count(), 0);
    assert.doesNotMatch(await page.locator('.ys').first().innerText(), /任务差分|当前提交|工作区类型/);
    await button('全选有建议的需求').click();
    await button('采纳所选建议（1）').click();
    const discarded = page.locator('.ys-version-rows > li').filter({ has: heading('自动保存筛选器') });
    await button('排除此项', discarded).click();
    await dialog.getByRole('combobox', { name: '原因' }).selectOption('outOfScope');
    await button('排除此项', dialog).click();
    const readyBadge = page.getByText('需求就绪', { exact: true });
    await readyBadge.waitFor();
    await screenshot('workbench-overview');
    await button('准备方案与计划').click();
    await button('确认方案并开始开发').waitFor();
    await stage(1).click();
    await button('调整方案').waitFor();
    await screenshot('architecture-design');
    assert.equal(await heading('需求清单').count(), 0);
    await button('查看开发计划').click();
    await checkPalette();
    await screenshot('task-planning');
    await button('编辑用例 REQ-001/1').click();
    assert.match(await dialog.getByRole('textbox').inputValue(), /accepts 31/);
    await button('保存用例', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('确认方案并开始开发').click();
    const cooperate = page.getByRole('textbox', { name: '补充信息' });
    await cooperate.waitFor();
    await button('查看执行会话').click();
    assert.equal(await button('返回工作台').evaluate(el => getComputedStyle(el).borderRadius), '8px');
    await button('返回工作台').click();
    await cooperate.fill('模拟验收环境就绪');
    await button('提交并继续').click();
    await page.getByText('第 1 轮验收', { exact: true }).waitFor();
    await screenshot('development-review');
    const progress = await checkPalette();
    assert.deepEqual(progress.slice(0, 3).map(step => step.tone), ['success', 'success', 'success']);
    await page.getByText('已通过 · 自动结项', { exact: true }).waitFor();
    await page.getByText('第 2 轮验收', { exact: true }).waitFor();
    await screenshot('automatic-acceptance');
    const saved = JSON.parse(await readFile(resolve(workspacePath, '.yansu/delivery.json'), 'utf8'));
    const accepted = saved.versions[0];
    assert.equal(accepted.job, null);
    const developer = accepted.history.find(row => row.phase === 'develop').sessionId;
    assert.ok(accepted.rounds.every(round => round.sessionId !== developer));
    console.log('v1', accepted.rounds.map(round => round.checks.map(check => check.result)));
    assert.equal(accepted.proofs[0].edited, true);
    assert.equal(accepted.rounds[1].checks.length, 4);
    assert.ok(accepted.rounds[1].checks.every(check => check.command.matched));
    assert.equal(accepted.inputRequests[0].response.note, '模拟验收环境就绪');
    assert.equal(accepted.requirements.find(row => row.title === '自动保存筛选器').status, 'retired');
    assert.equal(accepted.rounds[0].checks[0].result, 'FAIL');
    assert.equal(accepted.rounds[0].checks[0].command.exitCode, 1);
    assert.notEqual(accepted.rounds[0].sessionId, accepted.rounds[1].sessionId);
    assert.ok(accepted.rounds[1].checks.every(check => check.result === 'PASS' && check.command.exitCode === 0));
    assert.ok(model.calls.some(call => call.phase === 'repair'));
    let markdown;
    if (desktop) {
      // Exercise the real report button but keep file handling in the isolated test.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: scratch });
      await button('导出报告').click();
      const report = resolve(scratch, 'yansu-v1.md');
      for (let i = 0; i < 50 && !markdown; i++) {
        await new Promise(done => setTimeout(done, 200));
        markdown = await readFile(report, 'utf8').catch(() => null);
      }
      await cdp.detach();
    } else {
      const downloaded = page.waitForEvent('download');
      await button('导出报告').click();
      markdown = await readFile(await (await downloaded).path(), 'utf8');
    }
    assert.match(markdown, /第 2 轮验收/);
    assert.match(markdown, /returns CSV header/);
    const codePath = resolve(workspacePath, 'src/export.js');
    const code = await readFile(codePath, 'utf8');
    await writeFile(codePath, code + '\n// external edit\n');
    await page.locator('.ys-version-toolbar').getByText('待复验', { exact: true }).waitFor();
    await button('只读复验').click();
    await page.getByText('第 3 轮验收', { exact: true }).waitFor();
    await button('创建新版本').click();
    await dialog.getByRole('textbox', { name: '本次变化' }).fill('订单号中含逗号时加引号。');
    await button('保存版本', dialog).click();
    const select = page.getByRole('combobox', { name: 'PRD 版本' });
    await select.getByRole('option', { name: /v2/ }).waitFor({ state: 'attached' });
    await readyBadge.waitFor();
    await heading('订单号转义').waitFor();
    const state = async () => JSON.parse(await readFile(resolve(workspacePath, '.yansu/delivery.json'), 'utf8')).versions[0];
    assert.deepEqual((await state()).requirements.map(row => row.change), ['retained', 'retained', 'excluded', 'added']);
    await button('准备方案与计划').click();
    await button('确认方案并开始开发').waitFor();
    assert.equal((await state()).proofs.filter(row => row.inherited).length, 4);
    await button('重新编排').click();
    await dialog.locator('textarea').fill('再核对权限回归');
    await button('重新编排', dialog).click();
    await dialog.waitFor({ state: 'hidden' });
    await button('确认方案并开始开发').click();
    await page.getByText('5/5 项通过', { exact: true }).waitFor();
    assert.equal((await state()).rounds[0].checks.filter(check => check.command.matched).length, 5);
    await page.getByText('回归条件', { exact: true }).waitFor();
    await screenshot('regression');
    await button('只读复验').click();
    await button('人工核对').waitFor();
    await checkPalette();
    await screenshot('manual-review');
    assert.equal((await state()).rounds[1].checks[4].result, 'UNVERIFIED');
    assert.equal((await state()).job.status, 'blocked');
    await button('人工核对').click();
    await dialog.locator('textarea').fill('演示人工检查：订单号 A,B 的测试输出已复核。');
    await button('确认已验证', dialog).click();
    await page.getByText('已通过 · 含人工核对', { exact: true }).waitFor();
    for (const width of [820, 390, 1472]) {
      await page.setViewportSize({ width, height: 1050 });
      await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
      for (const index of [0, 1, 2, 3]) {
        await stage(index).click();
        const stages = await checkPalette();
        assert.ok(stages.every(step => step.check && step.fill === stages[0].fill));
        const panel = page.locator('.ys').first();
        assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth), '布局溢出 ' + width + '/' + index);
      }
      if (process.env.YANSU_KEEP_TEST_DATA) await screenshot('layout-' + width);
    }
    await select.selectOption('v1');
    await page.getByText('正在查看历史版本', { exact: true }).waitFor();
    assert.equal(await button('创建新版本').isDisabled(), true);
    await page.getByText('历史已通过 · 未检查当前代码', { exact: true }).waitFor();
    await button('继续此版本').click();
    await button('继续此版本', dialog).click();
    await button('创建新版本').waitFor();
    await select.selectOption('v2');
    await page.locator('.ys-more summary').click();
    await button('删除版本').click();
    await button('删除版本', dialog).click();
    await page.waitForFunction(el => !Array.from(el.options).some(option => option.value === 'v2'), await select.elementHandle());
    await page.setViewportSize({ width: 820, height: 1050 });
    assert.ok(await page.locator('.ys').first().evaluate(el => el.scrollWidth <= el.clientWidth));
    // A separate project must not inherit decisions. Exercise editing and restoring on fresh records.
    await button('新建需求').click();
    await dialog.getByRole('textbox', { name: '版本名称' }).fill('独立需求');
    await field.fill(pending);
    await button('保存版本', dialog).click();
    await button('全选有建议的需求').waitFor();
    assert.equal((await state()).basedOn, undefined);
    await button('＋ 补充需求').click();
    await dialog.getByRole('textbox', { name: '需求名称' }).fill('附加规则');
    await dialog.locator('textarea').fill('文件名包含日期');
    await button('补充需求', dialog).click();
    await button('查看已处理需求（2）').click();
    const added = page.locator('.ys-version-rows > li').filter({ has: heading('附加规则') });
    await button('编辑条件', added).click();
    await dialog.locator('textarea').fill('日期为 UTC');
    await button('编辑条件', dialog).click();
    await added.getByText('日期为 UTC', { exact: true }).waitFor();
    await button('排除', added).click();
    await button('排除此项', dialog).click();
    await button('恢复需求', added).click();
    await button('恢复需求', dialog).click();
    await button('编辑条件', added).waitFor();
    assert.equal((await state()).requirements.at(-1).criterion, '日期为 UTC');
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error('Harness output:', diagnostics());
    console.error('Browser errors:', errors);
    console.error('Visible UI:', (await page.locator('body').innerText().catch(() => '')).slice(-2500));
    console.error('Local model calls:', model.calls);
    throw error;
  }
  if (!desktop && !process.env.YANSU_VERIFY_ONLY) await cp(screenshots, resolve(repo, 'docs/images/workflow'), {
    recursive: true, filter: file => !file.includes('/layout-'),
  });
  verified = true;
  console.log('已验证两版交付、独立需求增删改与恢复、实际测试与复验、变更提示、回归、缺证据拦截、人工核对、宽窄布局和历史操作。', desktop ? 'Desktop 报告下载通过。' : 'Web 报告下载通过。');
} finally {
  await browser?.close();
  await stopHost();
  model.stop();
  if (verified) {
    plugin('remove', 'dsh-yansu');
    assert.equal(await installed(), false);
    console.log('Uninstalled dsh-yansu');
  }
  if (process.env.YANSU_KEEP_TEST_DATA) console.log('Isolated test files:', scratch);
  else await rm(scratch, { recursive: true, force: true });
}

async function stopHost() {
  if (host && host.exitCode === null && host.signalCode === null) {
    const finished = new Promise(done => host.once('exit', done));
    host.kill('SIGTERM');
    const timeout = setTimeout(() => host.kill('SIGKILL'), 5000);
    await finished;
    clearTimeout(timeout);
  }
}
