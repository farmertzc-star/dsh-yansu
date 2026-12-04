const dayMs = 24 * 60 * 60 * 1000;
const maxDays = 31;

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('日期无效');
  const time = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error('日期无效');
  return time;
}

function csv(value) {
  const escaped = String(value);
  return /[",\r\n]/.test(escaped) ? '"' + escaped.replaceAll('"', '""') + '"' : escaped;
}

export function exportOrders(orders, { from, to, canExport }) {
  if (canExport !== true) throw new Error('无订单导出权限');
  const first = date(from);
  const last = date(to);
  if (first > last || (last - first) / dayMs + 1 > maxDays) throw new Error('超出导出日期范围');
  const selected = orders.filter(order => order.date >= from && order.date <= to);
  return ['id,date', ...selected.map(order => [csv(order.id), csv(order.date)].join(','))].join('\n') + '\n';
}
