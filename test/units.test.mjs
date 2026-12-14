import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, formatDuration, formatCount, UnitError } from '../src/units.mjs';

test('数字按毫秒解析', () => {
  assert.equal(parseDuration(1500), 1500);
  assert.equal(parseDuration(0), 0);
});

test('带单位解析', () => {
  assert.equal(parseDuration('500ms'), 500);
  assert.equal(parseDuration('30s'), 30_000);
  assert.equal(parseDuration('1.5h'), 5_400_000);
  assert.equal(parseDuration('7d'), 604_800_000);
  assert.equal(parseDuration(' 2 m '), 120_000);
});

test('拒绝负数', () => {
  assert.throws(() => parseDuration(-1), UnitError);
  assert.throws(() => parseDuration('-5s'), UnitError);
});

test('拒绝 NaN 与 Infinity', () => {
  assert.throws(() => parseDuration(Number.NaN), UnitError);
  assert.throws(() => parseDuration(Number.POSITIVE_INFINITY), UnitError);
});

test('拒绝无单位字符串', () => {
  assert.throws(() => parseDuration('30'), UnitError);
  assert.throws(() => parseDuration('abc'), UnitError);
});

test('拒绝非数字非字符串', () => {
  assert.throws(() => parseDuration(null), UnitError);
  assert.throws(() => parseDuration({}), UnitError);
});

test('错误信息带上字段名', () => {
  assert.throws(() => parseDuration('x', 'store.ttlMs'), /store\.ttlMs/);
});

test('格式化保留可读单位', () => {
  assert.equal(formatDuration(0), '0ms');
  assert.equal(formatDuration(500), '500ms');
  assert.equal(formatDuration(1500), '1.5s');
  assert.equal(formatDuration(30_000), '30s');
  assert.equal(formatDuration(3_600_000), '1h');
  assert.equal(formatDuration(86_400_000), '1d');
  assert.equal(formatDuration(604_800_000), '7d');
});

test('格式化负数不崩', () => {
  assert.equal(formatDuration(-1500), '-1.5s');
});

test('数量格式化', () => {
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(11_000), '11k');
  assert.equal(formatCount(2_000_000), '2M');
  assert.equal(formatCount(3_500_000_000), '3.5B');
});
