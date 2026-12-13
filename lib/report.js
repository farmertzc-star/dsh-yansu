// Plain indented blocks keep arbitrary project text out of Markdown links and raw HTML.
function block(value) {
  return String(value ?? '').split(/\r?\n/).map(line => '    ' + line).join('\n');
}

export function deliveryReport(version, state) {
  const out = ['# 研序交付报告', block(version.id + ' · ' + version.title), state,
    version.basedOn && '基于 ' + version.basedOn, '## 交付范围'];
  for (const row of version.requirements ?? []) {
    out.push('### ' + row.id, block(row.title), block(row.status === 'retired'
      ? '已排除 · ' + (row.exclusion?.note || row.exclusion?.reason || '已撤回')
      : [row.change === 'retained' ? '回归' : '本版', row.criterion || row.question].join('\n')));
  }
  out.push('## 已登记的改动文件', block(version.changedFiles?.join('\n') || '未登记'));
  for (const [i, round] of version.rounds.entries()) {
    out.push('## 第 ' + (i + 1) + ' 轮验收', block([round.completedAt ? new Date(round.completedAt).toISOString() : '时间未记录',
      '候选指纹 ' + round.candidate, '验收会话 ' + round.sessionId].join('\n')));
    for (const check of round.checks) {
      const cmd = check.command;
      out.push('### ' + check.requirement + ' / ' + (check.condition ?? 1) + ' · ' + check.result,
        block([check.expected || '旧版需求级记录', '实际结果 ' + check.actual, '执行说明 ' + check.evidence,
          check.test && '计划用例 ' + check.test, cmd && cmd.command + ' · 退出码 ' + cmd.exitCode,
          cmd?.matched && '命中 ' + cmd.matched, check.reason && '初始判定 ' + check.reason,
          check.manual && '人工核对 ' + new Date(check.manual.at).toISOString() + ' · ' + check.manual.note].filter(Boolean).join('\n')));
    }
  }
  return out.filter(Boolean).join('\n\n') + '\n';
}
