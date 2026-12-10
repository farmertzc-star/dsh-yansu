import { createServer } from 'node:http';

const testCommand = 'node --test';
const status = (value, expect) => `node -e "const fs = require('node:fs'); const path = 'src/export.js'; const old = fs.readFileSync(path, 'utf8'); if (!old.includes('maxDays = ${expect}')) process.exit(1); fs.writeFileSync(path, old.replace('maxDays = ${expect}', 'maxDays = ${value}'));"`;

export async function startLocalModel() {
  const calls = [];
  const verifyRuns = new Map();
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.end(JSON.stringify({ data: [{ id: 'local-delivery' }] }));
    let text = '';
    for await (const part of req) text += part;
    const body = JSON.parse(text);
    const messages = JSON.stringify(body.messages);
    const runId = messages.match(/运行 ID ([a-f0-9-]+)/)?.[1];
    const existing = body.messages.flatMap(message => message.tool_calls ?? []);
    const requested = (name, args) => ({ name, arguments: JSON.stringify(args) });
    const progress = (action, more) => requested('yansu_delivery_progress', { runId, action, ...more });

    let phase;
    let sequence = [];
    if (messages.includes('只读需求分析阶段')) {
      phase = 'intake';
      sequence = [progress('analyze', { requirements: [
        { sourceId: 'REQ-001', title: '日期范围与边界', description: '查询日期区间含两端。', excerpt: '跨度 31 日通过',
          criterion: '跨度 31 日通过，32 日、逆序和无效日期被拒绝。' },
        { sourceId: 'REQ-002', title: '下载权限', description: '导出前校验权限。', excerpt: '缺少导出权限时拒绝执行，不生成 CSV。',
          ...(messages.includes('状态：待确认') ? { question: '缺少权限时应返回什么状态码？',
            suggestion: '无权限时返回 403，且不生成 CSV。' } : { criterion: '缺少权限时拒绝执行，且不生成 CSV。' }) },
        ...(messages.includes('自动保存筛选器是否进入本版') ? [{ title: '自动保存筛选器', description: '保存筛选配置。',
          excerpt: '自动保存筛选器是否进入本版', question: '是否在本版实现自动保存筛选器？' }] : []),
      ] })];
    } else if (messages.includes('拟定技术设计')) {
      phase = 'design';
      sequence = [progress('design', { designs: [
        { requirement: 'REQ-001', detail: '在查询前校验 UTC 日期范围，使用 31 天闭区间。覆盖非法日期和超限场景。' },
        { requirement: 'REQ-002', detail: '服务端先校验导出权限，再返回订单数据。以无权限请求作为拒绝访问的回归用例。' },
      ] })];
    } else if (messages.includes('请提交任务清单') || messages.includes('提交 tasks')) {
      phase = 'plan';
      sequence = [progress('plan', { tasks: [{
        title: '实现导出范围与权限检查', acceptance: '日期边界、非法日期与未授权访问的测试通过。',
        requirements: ['REQ-001', 'REQ-002'], dependencies: [], files: ['src/export.js', 'test/export.test.js'],
      }] })];
    } else if (messages.includes('按依赖实施')) {
      phase = 'develop';
      sequence = [progress('startTask', { task: 1 }), requested('bash', { command: status(30, 31), description: '准备范围回归候选' }),
        progress('finishTask', { task: 1 }), progress('implemented', { files: ['src/export.js'] })];
    } else if (messages.includes('修复上轮未通过')) {
      phase = 'repair';
      sequence = [requested('bash', { command: status(31, 30), description: '修复 31 天边界' }), progress('implemented', { files: ['src/export.js'] })];
    } else if (messages.includes('只读验收候选') && !verifyRuns.size && !messages.includes('模拟验收环境就绪')) {
      phase = 'verify';
      sequence = [progress('requestInput', { kind: 'info', requirement: 'REQ-002', detail: '请确认模拟验收环境已就绪。' })];
    } else if (messages.includes('只读验收候选')) {
      phase = 'verify';
      if (!verifyRuns.has(runId)) verifyRuns.set(runId, verifyRuns.size);
      const round = verifyRuns.get(runId);
      const failed = round === 0;
      sequence = [requested('bash', { command: testCommand, description: '运行订单导出测试' }), progress('verified', { checks: [
        { requirement: 'REQ-001', result: failed ? 'FAIL' : 'PASS', command: testCommand,
          actual: failed ? '实际测试中 31 天的日期范围被拒绝。' : '31 天范围通过，32 天和非法日期被拒绝。',
          evidence: failed ? 'node --test · 日期边界用例失败。' : 'node --test · 日期边界和非法日期测试通过。' },
        { requirement: 'REQ-002', result: failed ? 'UNVERIFIED' : 'PASS',
          ...(failed ? {} : { command: testCommand }),
          actual: failed ? '待本轮回归。' : '无权限请求在返回数据前被拒绝。',
          evidence: failed ? '等待复验。' : 'node --test · 权限用例通过。' },
      ] })];
      // Both requirements are affected by a failed aggregate command. Automatic repair should run for a failed round.
      if (failed) {
        const args = JSON.parse(sequence[1].arguments);
        args.checks[1] = { requirement: 'REQ-002', result: 'PASS', command: 'node --test --test-name-pattern="unauthorized"',
          actual: '无权限请求被拒绝。', evidence: '单独执行权限用例，通过。' };
        sequence.splice(1, 0, requested('bash', { command: args.checks[1].command, description: '单独测试未授权访问' }));
        sequence[2].arguments = JSON.stringify(args);
      }
    }

    if (body.messages.at(-1)?.role === 'tool' && /Error|错误|toolArgsError|找不到此候选|请在该阶段/.test(String(body.messages.at(-1).content))) {
      console.error('Harness fixture tool rejected:', body.messages.at(-1).content);
    }
    if (process.env.YANSU_KEEP_TEST_DATA && phase === 'verify' && body.messages.at(-1)?.role === 'tool') {
      console.log('Local verification result:', String(body.messages.at(-1).content).slice(-1000));
    }
    const next = sequence[existing.length];
    if (phase === 'repair' && !existing.length) await new Promise(resolve => setTimeout(resolve, 1600));
    if (phase && next) calls.push({ phase, runId, action: JSON.parse(next.arguments).action });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      id: 'local-delivery-chunk', object: 'chat.completion.chunk', created: 1, model: body.model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n');
    if (next) {
      emit({ role: 'assistant', tool_calls: [{ index: 0, id: 'local-' + existing.length, type: 'function', function: next }] });
      emit({}, 'tool_calls');
    } else {
      emit({ role: 'assistant', content: '本地流程测试结束。' });
      emit({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { port: server.address().port, calls, stop: () => { server.close(); server.closeAllConnections(); } };
}
