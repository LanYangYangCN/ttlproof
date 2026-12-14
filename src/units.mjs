// 时长解析与格式化。纯叶子。
//
// 只接受「数字（毫秒）」或「数字 + 单位」两种写法。拒绝负数、NaN、Infinity：
// 这些值一旦流进时间轴，算出来的窗口会静默变成负数或无穷，结论看着像个数。

const UNITS = [
  ['ms', 1],
  ['s', 1000],
  ['m', 60_000],
  ['h', 3_600_000],
  ['d', 86_400_000],
];

export class UnitError extends Error {}

export function parseDuration(value, label = 'duration') {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new UnitError(`${label} 必须是有限数字，收到 ${value}`);
    if (value < 0) throw new UnitError(`${label} 不能为负，收到 ${value}`);
    return value;
  }
  if (typeof value !== 'string') throw new UnitError(`${label} 必须是数字或时长字符串，收到 ${typeof value}`);
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/.exec(value.trim());
  if (!m) throw new UnitError(`${label} 无法解析：${JSON.stringify(value)}（示例：500ms / 30s / 24h / 7d）`);
  const n = Number(m[1]);
  const unit = UNITS.find(([name]) => name === m[2]);
  const ms = n * unit[1];
  if (!Number.isFinite(ms)) throw new UnitError(`${label} 溢出：${value}`);
  return ms;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return String(ms);
  if (ms === 0) return '0ms';
  const abs = Math.abs(ms);
  if (abs < 1000) return `${round(ms)}ms`;
  const unit = [...UNITS].reverse().find(([, size]) => abs >= size) ?? UNITS[0];
  return `${round(ms / unit[1])}${unit[0]}`;
}

function round(n) {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

export function formatCount(n) {
  if (!Number.isFinite(n)) return String(n);
  if (Math.abs(n) >= 1e9) return `${round(n / 1e9)}B`;
  if (Math.abs(n) >= 1e6) return `${round(n / 1e6)}M`;
  if (Math.abs(n) >= 1e4) return `${round(n / 1e3)}k`;
  return String(Math.round(n));
}
