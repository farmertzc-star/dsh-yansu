import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { commandEvidence } from '../lib/delivery.js';
import { openProject } from '../lib/flow.js';
import { createRunStore, reportProgress, runLifecycle } from '../lib/runs.js';

// Test the installed host and browser with actual command exit codes and an offline session-event fixture.
export async function verifyAutomatic(page, root) {
  const api = ({ action, workspace, body }) => page.evaluate(async ({ action, workspace, body }) => {
    const query = new URLSearchParams({ action });
    if (workspace) query.set('workspace', workspace);
    const response = await fetch('/yansu/api?' + query, body ? {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    } : {});
    return { status: response.status, data: await response.json() };
  }, { action, workspace, body });
  await page.getByRole('button', { name: '初始化工程文档', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '打开初始化会话', exact: true }).click();
  await page.getByRole('button', { name: '返回工作台', exact: true }).click();
  const current = await api({ action: 'workspaces' });
  assert.equal(current.status, 200);
  const registered = current.data.find(row => row.title === '订单导出示例');
  assert.ok(registered?.sessionIds?.length);
  const workspace = registered.id;
  // An offline fixture has no live model turn. Hold UI polling until the candidate is ready.
  const runs = '**/yansu/api?action=runs&workspace=*';
  const hold = route => route.fulfill({ json: [] });
  await page.route(runs, hold);
  const project = await openProject(root);
  const baseline = project.approvals.baseline;
  const start = await api({ action: 'runStart', workspace, body: {
    mode: 'prd', title: '一键验收复验', intake: '', sessionId: registered.sessionIds[0], baselineKey: baseline.key,
  } });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const runId = start.data.run.id;
  const store = createRunStore();
  const progress = async (input, more = {}) => {
    const project = await openProject(root);
    return store.update(root, runId, run => reportProgress(root, run, input, { project, ...more }));
  };
  await store.update(root, runId, run => runLifecycle(run, 'turn/start'));
  await progress({ action: 'design', detail: '在订单权限门槛之后校验 31 日的 UTC 范围。' });
  const reqs = ['REQ-001', 'REQ-002'];
  await progress({ action: 'plan', tasks: [{ title: '生成订单导出', acceptance: '核对日期边界和权限。', reqs }] });
  await progress({ action: 'startTask', task: 1 });
  await progress({ action: 'finishTask', task: 1 });
  const source = resolve(root, 'src/export.js');
  const original = await readFile(source, 'utf8');
  const command = 'node --test';
  const artifact = 'orders.csv';
  const originalCsv = 'id,date\nA1,2026-01-01\n';
  await writeFile(resolve(root, artifact), originalCsv);
  async function validate(expectedExit) {
    const verify = await progress({ action: 'verify', commands: [command], files: [artifact] }, { seq: 1 });
    const test = spawnSync(process.execPath, ['--test'], { cwd: root, encoding: 'utf8' });
    assert.equal(test.status, expectedExit, test.stdout);
    const callId = 'verify-order-export';
    const events = [
      {}, { seq: 1, type: 'tool/call', data: { name: 'bash', callId, arguments: { command } } },
      { seq: 2, type: 'tool/result', data: { meta: { cwd: root }, message: { toolCallId: callId,
        content: [{ type: 'text', text: test.stdout + (test.status ? '\n[exit code: ' + test.status + ']' : '') }] } } },
    ];
    const receipt = commandEvidence({ seq: events.length, eventAt: seq => events[seq], id: registered.sessionIds[0] },
      { command }, verify.verification.since, root);
    const evidence = '订单导出测试覆盖日期、输入和下载权限。';
    return progress({ action: 'finish', detail: '交付订单 CSV。', evidence, method: 'command', testResult: 'PASS',
      checks: reqs.map(req => ({ req, evidence, command })) }, { commands: [receipt] });
  }
  await writeFile(source, original.replace('maxDays = 31', 'maxDays = 30'));
  const failed = await validate(1);
  assert.equal(failed.stage, 'implement');
  assert.equal(failed.proposal, null);
  const denied = await api({ action: 'runApprove', workspace, body: {
    id: runId, actor: '离线运行验收', verdict: 'PASS', openIssues: 0, candidate: 'failed',
  } });
  assert.equal(denied.status, 409);
  await writeFile(source, original);
  const ready = await validate(0);
  assert.equal(ready.stage, 'review');
  await page.unroute(runs, hold);
  const card = page.getByRole('region', { name: '一键验收复验' });
  await card.getByRole('textbox', { name: '验收负责人' }).fill('离线运行验收');
  await card.getByRole('checkbox').check();
  const [approval] = await Promise.all([
    page.waitForResponse(response => response.url().includes('action=runApprove')),
    card.getByRole('button', { name: '确认验收并交付' }).click(),
  ]);
  const confirmation = await approval.json();
  assert.equal(approval.status(), 200, JSON.stringify(confirmation));
  const confirmed = await api({ action: 'runs', workspace });
  await card.getByText('已交付', { exact: true }).waitFor().catch(async error => {
    console.log('卡片与错误：', (await card.innerText().catch(() => '')).slice(0, 600), await page.getByRole('alert').allTextContents());
    throw error;
  });
  assert.equal(confirmed.data.find(run => run.id === runId)?.status, 'done');
  await writeFile(resolve(root, artifact), 'changed after delivery\n');
  const [file] = await Promise.all([
    page.waitForEvent('download'), card.getByRole('button', { name: artifact }).click(),
  ]);
  assert.equal(await readFile(await file.path(), 'utf8'), originalCsv);
  console.log('一键交付复验通过：真实测试失败无法结项，修复后在 Harness 验收并下载到归档原件。');
}
