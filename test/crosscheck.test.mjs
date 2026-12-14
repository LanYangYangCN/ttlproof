import test from 'node:test';
import assert from 'node:assert/strict';
import { wilson, compareRates } from '../src/crosscheck.mjs';

test('Wilson 区间包住点估计', () => {
  const [lo, hi] = wilson(50, 100);
  assert.ok(lo < 0.5 && hi > 0.5);
  assert.ok(lo > 0 && hi < 1);
});

test('0 次成功的下界是 0，上界大于 0', () => {
  const [lo, hi] = wilson(0, 100);
  assert.ok(lo >= 0 && lo < 1e-12);
  assert.ok(hi > 0 && hi < 0.1);
});

test('全部成功的上界是 1', () => {
  const [lo, hi] = wilson(100, 100);
  assert.equal(hi, 1);
  assert.ok(lo > 0.9);
});

test('预测为 0 且观测为 0 → 一致，不需要样本量门槛', () => {
  const r = compareRates(0, 0, 10);
  assert.equal(r.state, 'consistent');
});

test('预测为 0 但观测到 1 次 → 不一致', () => {
  const r = compareRates(0, 1, 1000);
  assert.equal(r.state, 'disagree');
});

test('预测落在区间内 → 一致', () => {
  const r = compareRates(0.5, 50, 100);
  assert.equal(r.state, 'consistent');
  assert.ok(r.expected >= 5);
});

test('预测远高于观测 → 不一致', () => {
  const r = compareRates(0.9, 10, 1000);
  assert.equal(r.state, 'disagree');
});

test('期望次数不足 5 → inconclusive，而不是假装一致', () => {
  const r = compareRates(1e-6, 0, 1000);
  assert.equal(r.state, 'inconclusive');
  assert.equal(r.reason, 'sample');
});

test('n=0 → inconclusive', () => {
  const r = compareRates(0.5, 0, 0);
  assert.equal(r.state, 'inconclusive');
  assert.equal(r.reason, 'empty');
});
