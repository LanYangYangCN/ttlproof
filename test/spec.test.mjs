import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSpec, SpecError } from '../src/spec.mjs';

const base = () => ({
  store: { ttlMs: '24h' },
  retry: { maxAttempts: 3, baseDelayMs: '1s', attemptTimeoutMs: '10s' },
});

test('最小合法 spec 填满默认值', () => {
  const s = normalizeSpec(base());
  assert.equal(s.store.ttlMs, 86_400_000);
  assert.equal(s.store.capacity, null);
  assert.equal(s.store.sweepIntervalMs, 0);
  assert.equal(s.store.writeDelayMs, 0);
  assert.equal(s.store.reuse, false);
  assert.equal(s.clock.source, 'wall');
  assert.equal(s.clock.skewMs, 0);
  assert.equal(s.traffic.arrivalsPerSecond, null);
  assert.equal(s.retry.factor, 2);
  assert.equal(s.retry.capDelayMs, null);
  assert.equal(s.retry.jitter, 'none');
  assert.equal(s.ordering, 'reserve-commit');
  assert.equal(s.releaseOnFailure, true);
  assert.equal(s.targetSurvival, 0.999);
  assert.equal(s.name, 'unnamed');
});

test('未知顶层字段直接拒绝（笔误会静默用默认值）', () => {
  const raw = { ...base(), ttl: '1h' };
  assert.throws(() => normalizeSpec(raw), /未知顶层字段/);
});

test('未知 store 字段直接拒绝', () => {
  const raw = base();
  raw.store.ttl = '1h';
  assert.throws(() => normalizeSpec(raw), /store\.ttl/);
});

test('缺 ttlMs 报错', () => {
  assert.throws(() => normalizeSpec({ store: {}, retry: {} }), /store\.ttlMs/);
});

test('ttlMs 为 0 报错', () => {
  assert.throws(() => normalizeSpec({ store: { ttlMs: 0 } }), /大于 0/);
});

test('capacity 允许 null 与正整数', () => {
  assert.equal(normalizeSpec({ ...base(), store: { ttlMs: '1h', capacity: null } }).store.capacity, null);
  assert.equal(normalizeSpec({ ...base(), store: { ttlMs: '1h', capacity: 10 } }).store.capacity, 10);
});

test('capacity 拒绝 0 与小数', () => {
  assert.throws(() => normalizeSpec({ ...base(), store: { ttlMs: '1h', capacity: 0 } }), SpecError);
  assert.throws(() => normalizeSpec({ ...base(), store: { ttlMs: '1h', capacity: 1.5 } }), SpecError);
});

test('maxAttempts 允许 null 表示无上限', () => {
  const s = normalizeSpec({ ...base(), retry: { maxAttempts: null } });
  assert.equal(s.retry.maxAttempts, null);
});

test('maxAttempts 拒绝 0', () => {
  assert.throws(() => normalizeSpec({ ...base(), retry: { maxAttempts: 0 } }), /≥1/);
});

test('jitter 只接受三个值', () => {
  assert.throws(() => normalizeSpec({ ...base(), retry: { maxAttempts: 2, jitter: 'half' } }), /jitter/);
});

test('ordering 只接受四个值', () => {
  assert.throws(() => normalizeSpec({ ...base(), ordering: 'two-phase' }), /ordering/);
});

test('targetSurvival 必须在 (0,1)', () => {
  assert.throws(() => normalizeSpec({ ...base(), targetSurvival: 1 }), SpecError);
  assert.throws(() => normalizeSpec({ ...base(), targetSurvival: 0 }), SpecError);
});

test('clock.source 只接受两个值', () => {
  assert.throws(() => normalizeSpec({ ...base(), clock: { source: 'cpu' } }), /clock\.source/);
});

test('arrivalsPerSecond 拒绝 0', () => {
  assert.throws(() => normalizeSpec({ ...base(), traffic: { arrivalsPerSecond: 0 } }), SpecError);
});

test('releaseOnFailure 必须是布尔', () => {
  assert.throws(() => normalizeSpec({ ...base(), releaseOnFailure: 'yes' }), SpecError);
});

test('非对象输入报错', () => {
  assert.throws(() => normalizeSpec([]), SpecError);
  assert.throws(() => normalizeSpec(null), SpecError);
});
