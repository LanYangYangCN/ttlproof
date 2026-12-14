// 解析层与模拟层的互证。纯叶子。
//
// 目标存活率常见 1e-6：这个量级用模拟根本测不出来。所以这里不假装「测过了」，
// 而是分三态：样本够 → 区间比对；样本不够 → inconclusive（不改变结论，只标注证据强度）。

export function wilson(successes, n, z = 3.2905) {
  if (n <= 0) return [0, 1];
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

export function compareRates(predicted, observed, n, { minExpected = 5 } = {}) {
  if (n <= 0) return { state: 'inconclusive', reason: 'empty', interval: [0, 1], expected: 0 };
  const interval = wilson(observed, n);
  // 预测为 0 时没有「需要观测到的次数」：观测到 0 次就是一致的，
  // 观测到任何一次都说明预测错了。
  if (predicted === 0) {
    return {
      state: observed === 0 ? 'consistent' : 'disagree',
      reason: observed === 0 ? 'zero' : 'zero-violated',
      interval,
      expected: 0,
    };
  }
  const expected = predicted * n;
  if (expected < minExpected) {
    return { state: 'inconclusive', reason: 'sample', interval, expected };
  }
  const inside = predicted >= interval[0] - 1e-12 && predicted <= interval[1] + 1e-12;
  return { state: inside ? 'consistent' : 'disagree', reason: inside ? 'inside' : 'outside', interval, expected };
}
