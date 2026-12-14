// 重试时间轴。纯叶子。
//
// 最坏跨度 = 所有退避延迟之和（最后一次尝试的起点）。
// 两个常见错误都写在这里挡住：
//   1. 用平均退避算跨度（抖动取 0.5 倍），于是窗口永远「刚好够」；
//   2. 把「尝试时长」加进跨度 —— 记录只需要活到检查那一刻，加进去会让 TTL 虚高。

export function attemptDelays(retry) {
  if (retry.maxAttempts === null) return null;
  const delays = [];
  for (let i = 1; i < retry.maxAttempts; i += 1) {
    let d = retry.baseDelayMs * retry.factor ** (i - 1);
    if (!Number.isFinite(d)) return null;
    if (retry.capDelayMs !== null) d = Math.min(d, retry.capDelayMs);
    delays.push(d);
  }
  return delays;
}

// 相对第一次尝试起点的偏移。抖动一律取该次延迟的上界：
// full jitter 是 [0,d]，equal 是 [d/2,d]，两者上界都是 d。
export function attemptOffsets(retry) {
  const delays = attemptDelays(retry);
  if (delays === null) return null;
  const offsets = [0];
  let t = 0;
  for (const d of delays) {
    t += d;
    if (!Number.isFinite(t)) return null;
    offsets.push(t);
  }
  return offsets;
}

// 记录必须活到「最后一次尝试开始」。尝试本身的时长不影响记录是否还在 ——
// 去重检查发生在尝试的起点。尝试时长影响的是另一件事：相邻两次尝试会不会重叠（见 minGapMs）。
export function horizonMs(retry) {
  const offsets = attemptOffsets(retry);
  if (offsets === null) return null;
  return offsets[offsets.length - 1];
}

// 相邻两次尝试的最小间隔。超时长于它，前一次还没结束下一次就开始了。
export function minGapMs(retry) {
  const delays = attemptDelays(retry);
  if (delays === null || delays.length === 0) return null;
  return Math.min(...delays);
}

export function describeRetry(retry) {
  if (retry.maxAttempts === null) return '重试次数无上限';
  if (retry.maxAttempts === 1) return `只尝试 1 次（超时 ${retry.attemptTimeoutMs}ms）`;
  const delays = attemptDelays(retry) ?? [];
  const last = delays[delays.length - 1] ?? 0;
  return `${retry.maxAttempts} 次尝试，退避 ${delays.length} 段，最后一段 ${Math.round(last)}ms`;
}
