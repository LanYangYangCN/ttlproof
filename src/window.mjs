// 窗口覆盖判定。纯叶子。
//
// 「TTL 24 小时」不是「记录能活 24 小时」：
//   - 记录写进去本身要花时间（异步落库 / 主从复制），这段时间里重试看不到它；
//   - 读写两侧的墙钟有偏差，读侧快 skew 就会提前判定过期。
//
// 时间轴（t=0 是第一次尝试开始）：
//   visibleAt = writeDelay           记录第一次可被读到
//   expiresAt = writeDelay + ttl - skew   记录最后一次可被读到
// 安全需要两件事同时成立：
//   1. 最后一次尝试「开始」的时刻 ≤ expiresAt（重试到达时记录还读得到）；
//   2. 第一次重试不落在 [0, visibleAt) 这个「记录还不存在」的空窗里。
// 为什么是「开始」而不是「结束」：去重表是在重试**到达**时查的。一次尝试跑到一半
// 记录过期没关系，那一次已经查过了；下一次到达才需要记录还在。
//
// 这里刻意 **不** 减去 sweepInterval：清扫只会在过期之后删，删得晚不会让记录更早消失。
// 清扫周期只影响容量占用（见 analyze.mjs 的容量窗口），不影响保留时长。

export function effectiveRetentionMs(store, clock) {
  const raw = store.ttlMs - clock.skewMs;
  return raw > 0 ? raw : 0;
}

export function coverage(store, clock, retry, horizon, offsets) {
  const retentionMs = effectiveRetentionMs(store, clock);
  const visibleAt = store.writeDelayMs;
  const expiresAt = visibleAt + retentionMs;
  const firstRetry = offsets && offsets.length > 1 ? offsets[1] : null;
  const invisibleHit = firstRetry !== null && firstRetry < visibleAt;

  if (horizon === null) {
    return { retentionMs, visibleAt, expiresAt, needMs: null, firstRetry, invisibleHit, covered: false, margin: 0, reason: 'unbounded' };
  }
  const covered = horizon <= expiresAt && !invisibleHit;
  const margin = horizon === 0 ? Number.POSITIVE_INFINITY : expiresAt / horizon;
  let reason = 'covered';
  if (!covered) reason = invisibleHit ? 'invisible-window' : 'short';
  return { retentionMs, visibleAt, expiresAt, needMs: horizon, firstRetry, invisibleHit, covered, margin, reason };
}
