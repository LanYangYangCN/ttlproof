import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOrdering } from '../src/ordering.mjs';

test('预留-提交-释放是唯一同时挡住两头的形状', () => {
  const r = classifyOrdering('reserve-commit', true);
  assert.equal(r.state, 'protected');
});

test('先执行后写记录 → 不受保护', () => {
  const r = classifyOrdering('effect-then-record', true);
  assert.equal(r.state, 'unprotected');
  assert.match(r.reason, /副作用/);
});

test('先标完成后执行 → 会丢', () => {
  const r = classifyOrdering('commit-before-effect', true);
  assert.equal(r.state, 'lost');
});

test('只写记录不释放 → 会卡住', () => {
  const r = classifyOrdering('record-only', true);
  assert.equal(r.state, 'stuck');
});

test('预留但不释放 → 失败后卡住', () => {
  const r = classifyOrdering('reserve-commit', false);
  assert.equal(r.state, 'stuck');
  assert.match(r.reason, /TTL/);
});

test('未知形状按不受保护处理，不按安全处理', () => {
  const r = classifyOrdering('whatever', true);
  assert.equal(r.state, 'unprotected');
});
