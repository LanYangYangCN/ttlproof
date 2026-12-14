// 反例的构造与「执行」。
//
// 反例不是打印一段时间线就完事：它必须被真的跑一遍。
// 跑不出重复执行，说明解析层的结论与可执行模型矛盾 —— 此时结论要撤回（W032），
// 而不是把反例写得更漂亮。

import { runSimulation } from './simulate.mjs';

const MAX_WITNESS_CAPACITY = 50_000;

export function growOffsets(retry, untilMs, limit = 1000) {
  const offsets = [0];
  let t = 0;
  let delay = retry.baseDelayMs > 0 ? retry.baseDelayMs : 1;
  for (let i = 0; i < limit; i += 1) {
    t += delay;
    offsets.push(t);
    if (t > untilMs) return offsets;
    let next = delay * retry.factor;
    if (!Number.isFinite(next)) return offsets;
    if (retry.capDelayMs !== null) next = Math.min(next, retry.capDelayMs);
    if (next <= delay && retry.capDelayMs !== null) next = delay;
    delay = next;
  }
  return offsets;
}

export function buildWitness(spec, facts) {
  const { coverage, capacity, offsets } = facts;

  if (coverage.reason === 'invisible-window') {
    return {
      kind: 'invisible',
      visibleAt: coverage.visibleAt,
      attemptAt: coverage.firstRetry,
      attemptIndex: 1,
      offsets,
      executable: true,
    };
  }

  if (coverage.reason === 'short' || coverage.reason === 'unbounded') {
    const list = coverage.reason === 'unbounded' ? growOffsets(spec.retry, coverage.expiresAt) : offsets;
    const idx = list.findIndex((o) => o > coverage.expiresAt);
    if (idx === -1) return null;
    return {
      kind: coverage.reason === 'unbounded' ? 'unbounded' : 'schedule',
      expiresAt: coverage.expiresAt,
      attemptAt: list[idx],
      attemptIndex: idx,
      offsets: list,
      executable: true,
    };
  }

  if (capacity && capacity.state === 'evicted') {
    const n = spec.store.capacity;
    if (n > MAX_WITNESS_CAPACITY) {
      return {
        kind: 'capacity',
        capacity: n,
        executable: false,
        note: `容量 ${n} 超过可执行反例上限 ${MAX_WITNESS_CAPACITY}，反例只以解析式给出`,
      };
    }
    const arrivals = Array.from({ length: n + 1 }, (_, i) => i);
    const retryAt = n + 1;
    return { kind: 'capacity', capacity: n, arrivals, retryAt, offsets: [0, retryAt], executable: true };
  }

  return null;
}

export function verifyWitness(spec, facts, witness) {
  if (!witness) return null;
  if (!witness.executable) return { reproduced: false, skipped: true, duplicates: 0, note: witness.note };
  let result;
  if (witness.kind === 'capacity') {
    result = runSimulation({
      arrivals: witness.arrivals,
      offsets: witness.offsets,
      capacity: witness.capacity,
      ttlMs: Math.max(spec.store.ttlMs, witness.retryAt + 1),
      writeDelayMs: 0,
    });
  } else {
    result = runSimulation({
      arrivals: [0],
      offsets: witness.offsets,
      capacity: Number.POSITIVE_INFINITY,
      ttlMs: facts.coverage.retentionMs,
      writeDelayMs: spec.store.writeDelayMs,
    });
  }
  return {
    reproduced: result.duplicateRequests > 0,
    skipped: false,
    duplicates: result.duplicateRequests,
    note: result.duplicateRequests > 0 ? '反例已跑出重复执行' : '反例没有跑出重复执行',
  };
}

export function describeWitness(witness) {
  if (!witness) return null;
  if (witness.kind === 'invisible') {
    return `记录在 ${witness.visibleAt}ms 才可见，但第 1 次重试在 ${witness.attemptAt}ms 就到了`;
  }
  if (witness.kind === 'capacity') {
    return `${witness.capacity} 个槽位，写入第 ${witness.capacity + 1} 条时最老的一条被挤出；它的重试在 ${witness.retryAt}ms 到达`;
  }
  return `记录在 ${witness.expiresAt}ms 过期，第 ${witness.attemptIndex + 1} 次尝试在 ${witness.attemptAt}ms 才到`;
}
