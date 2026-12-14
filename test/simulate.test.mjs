import test from 'node:test';
import assert from 'node:assert/strict';
import { runSimulation, poissonArrivals, mulberry32 } from '../src/simulate.mjs';

test('同一个种子产生同一条时间线', () => {
  const a = poissonArrivals(100, 20, 42);
  const b = poissonArrivals(100, 20, 42);
  assert.deepEqual(a, b);
  const c = poissonArrivals(100, 20, 43);
  assert.notDeepEqual(a, c);
});

test('到达时间严格升序', () => {
  const a = poissonArrivals(10, 100, 1);
  for (let i = 1; i < a.length; i += 1) assert.ok(a[i] > a[i - 1]);
});

test('记录在重试前过期 → 重复', () => {
  const r = runSimulation({ arrivals: [0], offsets: [0, 1000], ttlMs: 500 });
  assert.equal(r.duplicateRequests, 1);
  assert.equal(r.duplicateRate, 1);
});

test('记录活到重试之后 → 不重复', () => {
  const r = runSimulation({ arrivals: [0], offsets: [0, 1000], ttlMs: 5000 });
  assert.equal(r.duplicateRequests, 0);
});

test('容量挤出最老记录 → 它的重试重复', () => {
  const r = runSimulation({ arrivals: [0, 1, 2], offsets: [0, 10], capacity: 2, ttlMs: 10_000 });
  assert.equal(r.duplicateRequests, 1);
  assert.ok(r.evictions >= 1);
});

test('容量足够时不驱逐', () => {
  const r = runSimulation({ arrivals: [0, 1, 2], offsets: [0, 10], capacity: 10, ttlMs: 10_000 });
  assert.equal(r.evictions, 0);
  assert.equal(r.duplicateRequests, 0);
});

test('写入延迟造成空窗：第一次重试看不见记录', () => {
  const r = runSimulation({ arrivals: [0], offsets: [0, 100], ttlMs: 10_000, writeDelayMs: 500 });
  assert.equal(r.duplicateRequests, 1);
});

test('cohort 只统计完整落在观测区间内的请求', () => {
  const r = runSimulation({
    arrivals: [0, 10, 20],
    offsets: [0, 100],
    ttlMs: 50,
    cohort: { from: 5, to: 15 },
  });
  assert.equal(r.requests, 3);
  assert.equal(r.cohort, 1);
  assert.equal(r.duplicateRate, 1);
});

test('cohort 为空时重复率是 0 而不是 NaN', () => {
  const r = runSimulation({
    arrivals: [0, 1],
    offsets: [0, 100],
    ttlMs: 1000,
    cohort: { from: 100, to: 200 },
  });
  assert.equal(r.cohort, 0);
  assert.equal(r.duplicateRate, 0);
});

test('空输入直接报错，不返回真空通过', () => {
  assert.throws(() => runSimulation({ arrivals: [], offsets: [0], ttlMs: 1 }));
  assert.throws(() => runSimulation({ arrivals: [0], offsets: [], ttlMs: 1 }));
  assert.throws(() => runSimulation({ arrivals: [0], offsets: [0], ttlMs: 0 }));
});

test('mulberry32 输出在 [0,1) 内且可复现', () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  for (let i = 0; i < 100; i += 1) {
    const v = a();
    assert.ok(v >= 0 && v < 1);
    assert.equal(v, b());
  }
});
