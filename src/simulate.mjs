// 离散事件模拟。与解析层零共享判据代码：这里真的按时间推进、真的挤出最老的记录。
//
// 只统计「第一次重复」：一旦某次重试在记录缺席时执行，这次意图就已经重复了，
// 之后是否再写一条新记录不影响「是否发生过重复」这个判定。

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 泊松到达：指数间隔。返回相对时间（毫秒），严格升序。
export function poissonArrivals(ratePerSecond, count, seed = 1) {
  const rnd = mulberry32(seed);
  const out = [];
  let t = 0;
  for (let i = 0; i < count; i += 1) {
    const u = 1 - rnd();
    t += (-Math.log(u) / ratePerSecond) * 1000;
    out.push(t);
  }
  return out;
}

export function runSimulation({
  arrivals,
  offsets,
  capacity = Number.POSITIVE_INFINITY,
  ttlMs,
  writeDelayMs = 0,
  cohort = null,
}) {
  if (!Array.isArray(arrivals) || arrivals.length === 0) throw new Error('runSimulation: arrivals 不能为空');
  if (!Array.isArray(offsets) || offsets.length === 0) throw new Error('runSimulation: offsets 不能为空');
  if (!(ttlMs > 0)) throw new Error(`runSimulation: ttlMs 必须 >0，收到 ${ttlMs}`);

  // 只统计「整个重试窗口都在观测区间内」的那批请求：
  // 观测区间末尾的请求还没等到重试就被截断，算进去会把重复率系统性地拉低。
  const inCohort = (t) => cohort === null || (t >= cohort.from && t <= cohort.to);
  let cohortSize = 0;
  for (const a of arrivals) if (inCohort(a)) cohortSize += 1;

  const events = [];
  for (let r = 0; r < arrivals.length; r += 1) {
    events.push({ t: arrivals[r] + writeDelayMs, kind: 'write', r });
    for (let i = 1; i < offsets.length; i += 1) {
      events.push({ t: arrivals[r] + offsets[i], kind: 'attempt', r });
    }
  }
  events.sort((a, b) => a.t - b.t || (a.kind === b.kind ? a.r - b.r : a.kind === 'write' ? -1 : 1));

  const expireAt = new Map();
  const queue = [];
  let head = 0;
  let evictions = 0;
  let maxLive = 0;
  let duplicateAttempts = 0;
  const duplicated = new Set();

  function sweep(now) {
    while (head < queue.length) {
      const id = queue[head];
      const e = expireAt.get(id);
      if (e === undefined) {
        head += 1;
        continue;
      }
      if (e <= now) {
        expireAt.delete(id);
        head += 1;
        continue;
      }
      break;
    }
  }

  function enforce(now) {
    sweep(now);
    while (expireAt.size > capacity) {
      while (head < queue.length && !expireAt.has(queue[head])) head += 1;
      if (head >= queue.length) break;
      expireAt.delete(queue[head]);
      head += 1;
      evictions += 1;
    }
  }

  for (const ev of events) {
    if (ev.kind === 'write') {
      if (!expireAt.has(ev.r)) queue.push(ev.r);
      expireAt.set(ev.r, ev.t + ttlMs);
      enforce(ev.t);
      if (expireAt.size > maxLive) maxLive = expireAt.size;
    } else {
      const e = expireAt.get(ev.r);
      if (e === undefined || e <= ev.t) {
        duplicateAttempts += 1;
        if (inCohort(arrivals[ev.r])) duplicated.add(ev.r);
      }
    }
  }

  return {
    requests: arrivals.length,
    cohort: cohortSize,
    duplicateRequests: duplicated.size,
    duplicateAttempts,
    duplicateRate: cohortSize === 0 ? 0 : duplicated.size / cohortSize,
    evictions,
    maxLive,
  };
}
