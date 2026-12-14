import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage, effectiveRetentionMs } from '../src/window.mjs';

const store = (patch = {}) => ({ ttlMs: 60_000, writeDelayMs: 0, sweepIntervalMs: 0, ...patch });
const clock = (patch = {}) => ({ source: 'wall', skewMs: 0, ...patch });

test('无偏差时保留等于 TTL', () => {
  assert.equal(effectiveRetentionMs(store(), clock()), 60_000);
});

test('时钟偏差缩短保留', () => {
  assert.equal(effectiveRetentionMs(store(), clock({ skewMs: 10_000 })), 50_000);
});

test('偏差把过期时刻提前，而不是只缩短一个数字', () => {
  const c = coverage(store(), clock({ skewMs: 10_000 }), {}, 1000, [0, 1000]);
  assert.equal(c.retentionMs, 50_000);
  assert.equal(c.expiresAt, 50_000);
});

test('偏差大于 TTL 时保留为 0，不是负数', () => {
  assert.equal(effectiveRetentionMs(store({ ttlMs: 1000 }), clock({ skewMs: 5000 })), 0);
});

test('跨度刚好等于窗口时算覆盖', () => {
  const c = coverage(store(), clock(), {}, 60_000, [0, 60_000]);
  assert.equal(c.covered, true);
  assert.equal(c.margin, 1);
});

test('跨度超过窗口算不覆盖', () => {
  const c = coverage(store(), clock(), {}, 60_001, [0, 60_001]);
  assert.equal(c.covered, false);
  assert.equal(c.reason, 'short');
});

test('写入延迟把过期时刻往后推，而不是往前', () => {
  const c = coverage(store({ writeDelayMs: 5000 }), clock(), {}, 10_000, [0, 10_000]);
  assert.equal(c.visibleAt, 5000);
  assert.equal(c.expiresAt, 65_000);
  assert.equal(c.covered, true);
});

test('第一次重试落在记录可见之前 → 空窗期重复', () => {
  const c = coverage(store({ writeDelayMs: 8000 }), clock(), {}, 20_000, [0, 5000, 20_000]);
  assert.equal(c.invisibleHit, true);
  assert.equal(c.reason, 'invisible-window');
  assert.equal(c.covered, false);
});

test('清扫周期不影响保留时长', () => {
  const a = coverage(store({ sweepIntervalMs: 0 }), clock(), {}, 10_000, [0, 10_000]);
  const b = coverage(store({ sweepIntervalMs: 50_000 }), clock(), {}, 10_000, [0, 10_000]);
  assert.equal(a.expiresAt, b.expiresAt);
});

test('无重试时第一次重试为 null', () => {
  const c = coverage(store(), clock(), {}, 0, [0]);
  assert.equal(c.firstRetry, null);
  assert.equal(c.invisibleHit, false);
  assert.equal(c.covered, true);
});

test('无上限重试是 unbounded，不是 short', () => {
  const c = coverage(store(), clock(), {}, null, null);
  assert.equal(c.reason, 'unbounded');
  assert.equal(c.covered, false);
  assert.equal(c.needMs, null);
});
