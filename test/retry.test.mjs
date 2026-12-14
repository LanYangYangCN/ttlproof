import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptDelays, attemptOffsets, horizonMs, minGapMs, describeRetry } from '../src/retry.mjs';

const retry = (patch = {}) => ({
  maxAttempts: 4,
  baseDelayMs: 1000,
  factor: 2,
  capDelayMs: null,
  jitter: 'none',
  attemptTimeoutMs: 5000,
  ...patch,
});

test('指数退避', () => {
  assert.deepEqual(attemptDelays(retry()), [1000, 2000, 4000]);
});

test('退避上限生效', () => {
  assert.deepEqual(attemptDelays(retry({ capDelayMs: 3000 })), [1000, 2000, 3000]);
});

test('只尝试一次时没有延迟', () => {
  assert.deepEqual(attemptDelays(retry({ maxAttempts: 1 })), []);
  assert.deepEqual(attemptOffsets(retry({ maxAttempts: 1 })), [0]);
  assert.equal(horizonMs(retry({ maxAttempts: 1 })), 0);
});

test('次数无上限时返回 null，而不是一个很大的数', () => {
  assert.equal(attemptDelays(retry({ maxAttempts: null })), null);
  assert.equal(attemptOffsets(retry({ maxAttempts: null })), null);
  assert.equal(horizonMs(retry({ maxAttempts: null })), null);
  assert.equal(minGapMs(retry({ maxAttempts: null })), null);
});

test('偏移是延迟的前缀和', () => {
  assert.deepEqual(attemptOffsets(retry()), [0, 1000, 3000, 7000]);
});

test('跨度是最后一次尝试的起点，不含超时', () => {
  assert.equal(horizonMs(retry()), 7000);
  assert.equal(horizonMs(retry({ attemptTimeoutMs: 999_999 })), 7000);
});

test('最小间隔取第一段退避', () => {
  assert.equal(minGapMs(retry()), 1000);
  assert.equal(minGapMs(retry({ baseDelayMs: 300, factor: 1 })), 300);
});

test('factor=1 时每段等长', () => {
  assert.deepEqual(attemptDelays(retry({ factor: 1 })), [1000, 1000, 1000]);
});

test('baseDelay=0 时偏移全 0（相邻尝试重叠）', () => {
  assert.deepEqual(attemptOffsets(retry({ baseDelayMs: 0 })), [0, 0, 0, 0]);
  assert.equal(minGapMs(retry({ baseDelayMs: 0 })), 0);
});

test('溢出时返回 null 而不是 Infinity', () => {
  const r = retry({ maxAttempts: 4000, baseDelayMs: 1, factor: 10, capDelayMs: null });
  assert.equal(attemptDelays(r), null);
});

test('描述里带次数与最后一段', () => {
  assert.match(describeRetry(retry()), /4 次尝试/);
  assert.match(describeRetry(retry({ maxAttempts: null })), /无上限/);
  assert.match(describeRetry(retry({ maxAttempts: 1 })), /只尝试 1 次/);
});
