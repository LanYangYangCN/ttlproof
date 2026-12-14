import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, formatProbability } from '../src/analyze.mjs';
import { normalizeSpec } from '../src/spec.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(name, opts) {
  const raw = JSON.parse(readFileSync(join(ROOT, 'examples/specs', `${name}.json`), 'utf8'));
  return analyze(normalizeSpec(raw), opts);
}

const cases = [
  ['safe', 'safe', 0, []],
  ['short-ttl', 'unsafe', 1, ['W001']],
  ['unbounded', 'unsafe', 1, ['W003']],
  ['thin-margin', 'at-risk', 1, ['W002']],
  ['skew', 'at-risk', 1, ['W004']],
  ['write-delay', 'at-risk', 1, ['W005']],
  ['overlap', 'unsafe', 1, ['W006']],
  ['slow-sweeper', 'at-risk', 1, ['W007']],
  ['capacity-small', 'unsafe', 1, ['W010']],
  ['capacity-missing', 'unknown', 3, ['W011']],
  ['rate-missing', 'unknown', 3, ['W012']],
  ['reuse', 'unknown', 3, ['W013']],
  ['capacity-thin', 'at-risk', 1, ['W014']],
  ['effect-then-record', 'unsafe', 1, ['W020']],
  ['no-release', 'at-risk', 1, ['W021']],
  ['commit-before-effect', 'unsafe', 1, ['W022']],
];

for (const [name, verdict, exitCode, codes] of cases) {
  test(`夹具 ${name} → ${verdict} / ${codes.join(',') || '无发现'}`, () => {
    const r = run(name);
    assert.equal(r.verdict, verdict);
    assert.equal(r.exitCode, exitCode);
    assert.deepEqual(r.findings.map((f) => f.code), codes);
  });
}

test('safe 夹具的三层事实都成立', () => {
  const r = run('safe');
  assert.equal(r.facts.coverage.covered, true);
  assert.equal(r.facts.capacity.state, 'sufficient');
  assert.equal(r.facts.ordering.state, 'protected');
});

test('short-ttl 的反例是时间线，且已复现', () => {
  const r = run('short-ttl');
  assert.equal(r.witness.kind, 'schedule');
  assert.equal(r.witness.check.reproduced, true);
  assert.ok(r.witness.attemptAt > r.witness.expiresAt);
});

test('capacity-small 的反例是容量，且已复现', () => {
  const r = run('capacity-small');
  assert.equal(r.witness.kind, 'capacity');
  assert.equal(r.witness.check.reproduced, true);
  assert.equal(r.witness.capacity, 1000);
});

test('unbounded 的反例由逐次放大退避构造', () => {
  const r = run('unbounded');
  assert.equal(r.witness.kind, 'unbounded');
  assert.ok(r.witness.attemptIndex > 1);
  assert.equal(r.witness.check.reproduced, true);
});

test('未知不会被折叠成安全：容量缺失时结论是 unknown', () => {
  const r = run('capacity-missing');
  assert.equal(r.verdict, 'unknown');
  assert.notEqual(r.verdict, 'safe');
  assert.equal(r.facts.capacity.state, 'unknown');
});

test('已证伪的错误盖过未知（unsafe 优先于 unknown）', () => {
  const raw = JSON.parse(readFileSync(join(ROOT, 'examples/specs/capacity-missing.json'), 'utf8'));
  raw.ordering = 'effect-then-record';
  const r = analyze(normalizeSpec(raw));
  assert.equal(r.verdict, 'unsafe');
  assert.ok(r.findings.some((f) => f.code === 'W011'));
  assert.ok(r.findings.some((f) => f.code === 'W020'));
});

test('--verify 在观测窗口短于重试跨度时明确说窗口不够', () => {
  const r = run('safe', { verify: true, requests: 5000 });
  assert.equal(r.crosscheck.state, 'inconclusive');
  assert.equal(r.crosscheck.reason, 'window');
  assert.equal(r.verdict, 'safe');
});

test('--verify 在容量严重不足时解析与模拟一致', () => {
  const r = run('capacity-small', { verify: true, requests: 20_000 });
  assert.equal(r.crosscheck.state, 'consistent');
  assert.ok(r.crosscheck.requests > 1000);
});

test('概率格式化区分 0 / 极小 / 百分比', () => {
  assert.equal(formatProbability(0), '0');
  assert.match(formatProbability(1e-9), /e-9/);
  assert.equal(formatProbability(0.5), '50.00%');
});

test('窗口内记录数超出精确范围时弃权，不硬算', () => {
  const spec = normalizeSpec({
    store: { ttlMs: '1h', capacity: 1_000_000, sweepIntervalMs: 0 },
    traffic: { arrivalsPerSecond: 1_000_000 },
    retry: { maxAttempts: 2, baseDelayMs: '20s', attemptTimeoutMs: '1s' },
  });
  const r = analyze(spec);
  assert.ok(r.findings.some((f) => f.code === 'W015'));
  assert.equal(r.verdict, 'unknown');
});

test('发现按编号升序，顺序稳定', () => {
  const r = run('overlap');
  const codes = r.findings.map((f) => f.code);
  assert.deepEqual(codes, [...codes].sort());
});
