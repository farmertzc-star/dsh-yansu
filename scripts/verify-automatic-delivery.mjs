import { createServer } from 'node:http';

const testCommand = 'node --test --test-reporter=tap';
const subset = testCommand + ' --test-name-pattern="rejects|header"';
const baseProofs = [
  { requirement: 'REQ-001', condition: 1, test: 'accepts 31 inclusive days and keeps orders on both endpoints' },
  { requirement: 'REQ-001', condition: 2, test: 'rejects 32 days, reverse ranges and invalid dates' },
  { requirement: 'REQ-002', condition: 1, test: 'rejects unauthorized access before returning any data' },
  { requirement: 'REQ-002', condition: 2, test: 'returns CSV header for authorized access' },
];
const status = (value, expect) => `node -e "const fs = require('node:fs'); const path = 'src/export.js'; const old = fs.readFileSync(path, 'utf8'); if (!old.includes('maxDays = ${expect}')) process.exit(1); fs.writeFileSync(path, old.replace('maxDays = ${expect}', 'maxDays = ${value}'));"`;

export async function startLocalModel() {
  const calls = [];
  const verifyRuns = new Map();
  let designBarrier;
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.end(JSON.stringify({ data: [{ id: 'local-delivery' }] }));
    let text = '';
    for await (const part of req) text += part;
    const body = JSON.parse(text);
    const messages = JSON.stringify(body.messages);
    const runId = messages.match(/运行 ID ([a-f0-9-]+)/)?.[1];
    const revision = messages.includes('订单号中含逗号时加引号');
    const proofs = revision ? [...baseProofs, { requirement: 'REQ-004', condition: 1, test: 'quotes order numbers containing commas' }] : baseProofs;
    const existing = body.messages.flatMap(message => message.tool_calls ?? []);
    const requested = (name, args) => ({ name, arguments: JSON.stringify(args) });
    const progress = (action, more) => requested('yansu_delivery_progress', { runId, action, ...more });

    let phase;
    let sequence = [];
    if (messages.includes('只读需求分析阶段')) {
      phase = 'intake';
      sequence = [progress('analyze', { requirements: [
        { sourceId: 'REQ-001', title: '日期范围与边界', description: '查询日期区间含两端。', excerpt: '跨度 31 日通过',
          criterion: '跨度 31 日通过，包含首尾。\n拒绝 32 日、逆序和无效日期。' },
        { sourceId: 'REQ-002', title: '下载权限', description: '导出前校验权限。', excerpt: '缺少导出权限时拒绝执行，不生成 CSV。',
          ...(messages.includes('状态：待确认') ? { question: '如何验证有权限与无权限两种调用？',
            suggestion: '无权限时抛错，不返回 CSV。\n有权限时返回含表头的 CSV。' } : { criterion: '缺少权限时拒绝执行，且不生成 CSV。' }) },
        ...(messages.includes('自动保存筛选器是否进入本版') ? [{ title: '自动保存筛选器', description: '保存筛选配置。',
          excerpt: '自动保存筛选器是否进入本版', question: '是否在本版实现自动保存筛选器？' }] : []),
        ...(revision ? [{ title: '订单号转义', description: '保护 CSV 列结构', excerpt: '订单号中含逗号时加引号', criterion: '订单号中含逗号时加引号。' }] : []),
      ] })];
    } else if (messages.includes('拟定技术设计')) {
      phase = 'design';
      sequence = [progress('design', { designs: [
        { requirement: 'REQ-001', detail: '在查询前校验 UTC 日期范围，使用 31 天闭区间。覆盖非法日期和超限场景。' },
        { requirement: 'REQ-002', detail: '服务端先校验导出权限，再返回订单数据。以无权限请求作为拒绝访问的回归用例。' },
        ...(revision ? [{ requirement: 'REQ-004', detail: '用逗号分隔的订单号校验 CSV 转义。' }] : []),
      ] })];
    } else if (messages.includes('请提交任务清单') || messages.includes('提交 tasks')) {
      phase = 'plan';
      sequence = [progress('plan', { proofs: revision ? proofs.slice(-1) : proofs, tasks: [{
        title: revision ? '增加订单号转义测试并回归' : '实现导出范围与权限检查', acceptance: revision ? '逗号转义正确，日期与权限规则保留。' : '日期边界、非法日期与未授权访问的测试通过。',
        requirements: revision ? ['REQ-001', 'REQ-002', 'REQ-004'] : ['REQ-001', 'REQ-002'], dependencies: [], files: ['src/export.js', 'test/export.test.js'],
      }] })];
    } else if (messages.includes('按依赖实施')) {
      phase = 'develop';
      const test = "test('quotes order numbers containing commas', () => { assert.match(exportOrders([{ id: 'A,B', date: request.from }], request), /\"A,B\"/); });";
      const update = "node -e \"require('node:fs').appendFileSync('test/export.test.js', Buffer.from('" + Buffer.from('\n' + test + '\n').toString('base64') + "', 'base64'))\"";
      sequence = [progress('startTask', { task: 1 }), requested('bash', { command: revision ? update : status(30, 31),
        description: revision ? '添加订单号转义测试' : '准备范围回归候选' }),
        progress('finishTask', { task: 1 }), progress('implemented', { files: [revision ? 'test/export.test.js' : 'src/export.js'] })];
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
      const descriptions = ['31 天范围通过，保留首尾订单。', '超限、逆序和非法日期被拒绝。', '无权限调用被拒绝。', '授权调用返回 id,date 表头。', '订单号 A,B 使用引号包围。'];
      sequence = [requested('bash', { command: testCommand, description: '运行订单导出测试' })];
      if (failed) sequence.push(requested('bash', { command: subset, description: '单独核验非边界用例' }));
      sequence.push(progress('verified', { checks: proofs.map(({ requirement, condition }, i) => ({
        requirement, condition, result: failed && !i ? 'FAIL' : 'PASS',
        command: revision && round === 4 && i === 4 ? undefined : failed && i ? subset : testCommand,
        actual: failed && !i ? '31 天的日期范围被拒绝。' : descriptions[i],
        evidence: failed && !i ? '边界用例抛出超出导出日期范围错误。' : '已运行对应的 Node 测试。',
      })) }));
    }

    if (body.messages.at(-1)?.role === 'tool' && /Error|错误|toolArgsError|找不到此候选|请在该阶段/.test(String(body.messages.at(-1).content))) {
      console.error('Harness fixture tool rejected:', body.messages.at(-1).content);
    }
    if (process.env.YANSU_KEEP_TEST_DATA && phase === 'verify' && body.messages.at(-1)?.role === 'tool') {
      console.log('Local verification result:', String(body.messages.at(-1).content).slice(-1000));
    }
    const next = sequence[existing.length];
    if (phase === 'design' && designBarrier) await designBarrier;
    if (phase === 'repair' && !existing.length) await new Promise(resolve => setTimeout(resolve, 1600));
    if (phase && next) calls.push({ phase, runId, action: JSON.parse(next.arguments).action });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const emit = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      id: 'local-delivery-chunk', object: 'chat.completion.chunk', created: 1, model: body.model,
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n');
    if (messages.includes('研序只读工作事项')) {
      if (body.tools?.length) throw new Error('只读分析不应提供工具。');
      const found = messages.includes('UPDATE lock_timeout');
      const free = messages.includes('完成自由任务');
      emit({ role: 'assistant', content: JSON.stringify({
        summary: free ? '授权检查发生在导出前。' : found ? '状态更新因等待锁超时而失败。' : '已收到支付回调，缺少更新结果。',
        next: '仅覆盖样本，需核对重试记录。', question: found || free ? '' : '请提供消费日志。',
        ...(messages.includes('单文件改动提案') && { content: '# 导出权限说明\n导出前检查用户权限。\n' }),
        located: found, evidence: [{ id: found ? 'E2' : 'E1', quote: found ? 'UPDATE lock_timeout' : free ? '权限校验' : '支付成功',
          observation: found ? '更新超时' : '用户描述' }],
      }) });
      emit({}, 'stop');
    } else if (next) {
      emit({ role: 'assistant', tool_calls: [{ index: 0, id: 'local-' + existing.length, type: 'function', function: next }] });
      emit({}, 'tool_calls');
    } else {
      emit({ role: 'assistant', content: '本地流程测试结束。' });
      emit({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { port: server.address().port, calls,
    holdDesign() {
      let release;
      designBarrier = new Promise(resolve => { release = resolve; });
      return () => { designBarrier = null; release(); };
    },
    stop: () => { server.close(); server.closeAllConnections(); } };
}
