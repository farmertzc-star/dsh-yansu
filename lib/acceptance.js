import { ProjectError } from './workspace.js';
import { text } from './delivery.js';

function requireValid(ok, message) {
  if (!ok) throw new ProjectError(message, 400);
}

const key = row => row.requirement + '/' + (row.condition ?? 1);

export function conditions(version) {
  return version.requirements.filter(row => row.status === 'confirmed').flatMap(row =>
    (row.criterion || row.title || row.id).trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      .map((expected, i) => ({ requirement: row.id, condition: i + 1, expected })));
}

function indexRows(input, expected, label) {
  requireValid(Array.isArray(input), '请提交' + label);
  const found = new Map();
  const ids = new Set(expected.map(key));
  for (const row of input) {
    requireValid(typeof row?.requirement === 'string' && Number.isInteger(row.condition ?? 1) &&
      ids.has(key(row)) && !found.has(key(row)), label + '存在未知或重复的验收条件。');
    found.set(key(row), row);
  }
  return found;
}

export function proofPlan(version, input = []) {
  const expected = conditions(version);
  const found = indexRows(input, expected, '验证计划');
  const retained = new Set(version.requirements.filter(row => row.change === 'retained').map(row => row.id));
  const previous = new Map(version.previousTests?.map(row => [key(row), row]));
  return expected.map(item => {
    const row = found.get(key(item));
    const prior = previous.get(key(item));
    const inherited = retained.has(item.requirement) && prior?.expected === item.expected && prior.test;
    const test = inherited || (row?.test ? text(row.test, 300, '测试用例名称') : '');
    requireValid(!/[\r\n]/.test(test), '请提供单行测试用例名称。');
    return { ...item, test, ...(inherited ? { inherited: true } : {}) };
  });
}

// Match actual successful test lines only. Never persist the entire terminal transcript.
export function passedLine(output, name) {
  if (!name || !output) return;
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[\d;]*m/g, '').trim();
    if (/#\s*(skip|todo)\b/i.test(line)) continue;
    const match = /^(?:ok \d+ - |[✔✓]\s+|PASS\s+)(.+)$/.exec(line);
    if (match && match[1].replace(/ \([\d.]+\s*m?s\)$/, '') === name) return line.slice(0, 500);
  }
}

export function validateChecks(version, checks, commandFor) {
  const plan = version.proofs ?? proofPlan(version);
  const found = indexRows(checks, plan, '验收结果');
  requireValid(found.size === plan.length && plan.length, '请逐条覆盖本版所有有效需求及每个验收条件。');
  return plan.map(item => {
    const row = found.get(key(item));
    requireValid(['PASS', 'FAIL', 'UNVERIFIED'].includes(row.result), '请填写有效的验收结论。');
    const actual = text(row.actual, 2000, '实际结果');
    const evidence = text(row.evidence, 3000, '验收证据');
    const command = row.command && commandFor(text(row.command, 1500, '验证命令'), item.test);
    requireValid(!command || command.exitCode === 0 || row.result !== 'PASS', '实际测试命令未通过。');
    const missing = row.result === 'PASS' && !(command?.matched && item.test && passedLine(command.matched, item.test));
    return { ...item, result: missing ? 'UNVERIFIED' : row.result, actual, evidence,
      ...(missing ? { reason: !item.test ? '未登记可自动核验的用例，需人工核对。' : !command ? '未绑定本轮测试命令。' : '未找到约定用例的通过记录。' } : {}),
      ...(command ? { command } : {}) };
  });
}

export function attest(version, input, candidate) {
  const round = version.rounds.at(-1);
  requireValid(version.job?.phase === 'verify' && version.job.status === 'blocked' && !version.inputRequests?.some(row => !row.response) &&
    round && candidate && round.candidate === candidate && input.round === version.rounds.length, '候选已变化或当前无法确认，请重新验收。');
  const check = round.checks.find(row => key(row) === key(input));
  requireValid(check?.result === 'UNVERIFIED' && check.expected && (!check.command || check.command.exitCode === 0), '只可核对尚未验证且无失败命令的条件。');
  check.manual = { previousResult: check.result, note: text(input.note, 1500, '人工验证过程与结果'), at: Date.now() };
  check.result = 'PASS';
  if (round.checks.every(row => row.result === 'PASS')) version.job = null;
  else if (round.checks.every(row => row.result !== 'UNVERIFIED')) version.job.reason = '仍有失败条件，请解决后复验。';
}
