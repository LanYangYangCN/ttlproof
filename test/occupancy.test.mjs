import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lgamma,
  gammaQ,
  poissonCdf,
  poissonQuantile,
  evictionProbability,
  requiredCapacity,
  expectedOccupancy,
} from '../src/occupancy.mjs';

test('lgamma 与已知值一致', () => {
  assert.ok(Math.abs(lgamma(5) - Math.log(24)) < 1e-12);
  assert.ok(Math.abs(lgamma(1)) < 1e-12);
  assert.ok(Math.abs(lgamma(0.5) - Math.log(Math.sqrt(Math.PI))) < 1e-10);
});

test('gammaQ 边界', () => {
  assert.equal(gammaQ(1, 0), 1);
  assert.ok(Math.abs(gammaQ(1, 1) - Math.exp(-1)) < 1e-12);
});

test('Poisson CDF 与精确求和一致', () => {
  const cases = [
    [0, 1, 0.36787944117144233],
    [3, 2, 0.8571234604985472],
    [10, 10, 0.5830397501929871],
    [100, 100, 0.5265621985300171],
    [1000, 900, 0.999509367267257],
  ];
  for (const [k, lambda, want] of cases) {
    const got = poissonCdf(k, lambda);
    assert.ok(Math.abs(got - want) < 1e-9, `k=${k} λ=${lambda}: ${got} vs ${want}`);
  }
});

test('Poisson CDF 边界：k<0 为 0，λ=0 为 1', () => {
  assert.equal(poissonCdf(-1, 5), 0);
  assert.equal(poissonCdf(0, 0), 1);
});

test('Poisson CDF 单调不减', () => {
  let prev = 0;
  for (let k = 0; k <= 30; k += 1) {
    const cur = poissonCdf(k, 10);
    assert.ok(cur >= prev - 1e-15, `k=${k}`);
    prev = cur;
  }
});

test('分位数给出最小的 k', () => {
  const k = poissonQuantile(0.999, 10);
  assert.equal(k, 21);
  assert.ok(poissonCdf(k - 1, 10) < 0.999);
  assert.ok(poissonCdf(k, 10) >= 0.999);
});

test('分位数拒绝非法 p', () => {
  assert.throws(() => poissonQuantile(0, 1));
  assert.throws(() => poissonQuantile(1, 1));
});

test('λ=0 时所需容量为 1', () => {
  assert.equal(requiredCapacity(0.999, 0), 1);
});

test('驱逐概率在容量边界上按 capacity-1 计算', () => {
  // P(Poisson(10) ≥ 10) = 1 − P(X ≤ 9) = 0.5420702855…
  const p = evictionProbability(10, 10);
  assert.ok(Math.abs(p - 0.5420702855) < 1e-9, `实际 ${p}`);
});

test('容量越大驱逐概率越小', () => {
  const a = evictionProbability(900, 1000);
  const b = evictionProbability(1100, 1000);
  assert.ok(a > b, `${a} 应大于 ${b}`);
  assert.ok(a > 0.5);
  assert.ok(b < 0.01);
});

test('驱逐概率在边界上单调且不越界', () => {
  for (const cap of [1, 2, 10, 100]) {
    const p = evictionProbability(cap, 50);
    assert.ok(p >= 0 && p <= 1);
  }
});

test('容量远大于到达数时驱逐概率为 0', () => {
  assert.equal(evictionProbability(1_000_000, 1000), 0);
});

test('所需容量随目标存活率上升', () => {
  const loose = requiredCapacity(0.99, 10_000);
  const tight = requiredCapacity(0.999999, 10_000);
  assert.ok(tight > loose, `${tight} 应大于 ${loose}`);
  assert.ok(loose >= 10_000);
});

test('期望占用 = 速率 × 秒数', () => {
  assert.equal(expectedOccupancy(200, 60_000), 12_000);
});

test('非法 λ 直接报错而不是返回 NaN', () => {
  assert.throws(() => poissonCdf(3, -1));
  assert.throws(() => poissonCdf(Number.NaN, 1));
});
