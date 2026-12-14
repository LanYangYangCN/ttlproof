import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.mjs';
import { normalizeSpec } from '../src/spec.mjs';
import { buildWitness, verifyWitness, describeWitness, growOffsets } from '../src/witness.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function load(name) {
  return normalizeSpec(JSON.parse(readFileSync(join(ROOT, 'examples/specs', `${name}.json`), 'utf8')));
}

test('safe 没有反例', () => {
  const spec = load('safe');
  const r = analyze(spec);
  assert.equal(buildWitness(spec, r.facts), null);
});

test('short-ttl 的反例指向第一次越过过期时刻的尝试', () => {
  const spec = load('short-ttl');
  const r = analyze(spec);
  const w = buildWitness(spec, r.facts);
  assert.equal(w.kind, 'schedule');
  assert.ok(w.offsets[w.attemptIndex] > w.expiresAt);
  assert.ok(w.offsets[w.attemptIndex - 1] <= w.expiresAt);
});

test('反例经模拟复现', () => {
  const spec = load('short-ttl');
  const r = analyze(spec);
  const w = buildWitness(spec, r.facts);
  const check = verifyWitness(spec, r.facts, w);
  assert.equal(check.reproduced, true);
  assert.ok(check.duplicates >= 1);
});

test('容量反例按 N+1 条写入构造', () => {
  const spec = load('capacity-small');
  const r = analyze(spec);
  const w = buildWitness(spec, r.facts);
  assert.equal(w.arrivals.length, w.capacity + 1);
  assert.equal(verifyWitness(spec, r.facts, w).reproduced, true);
});

test('容量过大时反例只给解析式，不假装执行过', () => {
  const spec = normalizeSpec({
    store: { ttlMs: '24h', capacity: 100_000, sweepIntervalMs: 0 },
    traffic: { arrivalsPerSecond: 200_000 },
    retry: { maxAttempts: 2, baseDelayMs: '1s', attemptTimeoutMs: '1s' },
  });
  const r = analyze(spec);
  const w = buildWitness(spec, r.facts);
  assert.equal(w.kind, 'capacity');
  assert.equal(w.executable, false);
  const check = verifyWitness(spec, r.facts, w);
  assert.equal(check.skipped, true);
  assert.match(check.note, /上限/);
});

test('growOffsets 严格递增并在越过目标后停下', () => {
  const offsets = growOffsets({ baseDelayMs: 1000, factor: 2, capDelayMs: null }, 10_000);
  for (let i = 1; i < offsets.length; i += 1) assert.ok(offsets[i] > offsets[i - 1]);
  assert.ok(offsets[offsets.length - 1] > 10_000);
});

test('growOffsets 在 base=0 时也前进（否则永远追不上）', () => {
  const offsets = growOffsets({ baseDelayMs: 0, factor: 2, capDelayMs: null }, 100);
  assert.ok(offsets[offsets.length - 1] > 100);
});

test('反例不成立时如实返回 false（不产绿灯）', () => {
  const spec = load('safe');
  const r = analyze(spec);
  const fake = { kind: 'schedule', offsets: [0, 500], expiresAt: 100, attemptAt: 500, attemptIndex: 1, executable: true };
  const check = verifyWitness(spec, { ...r.facts, coverage: { ...r.facts.coverage, retentionMs: 1000 } }, fake);
  assert.equal(check.reproduced, false);
});

test('describeWitness 三种形状都有可读描述', () => {
  assert.match(describeWitness({ kind: 'invisible', visibleAt: 800, attemptAt: 100 }), /才可见/);
  assert.match(describeWitness({ kind: 'capacity', capacity: 10, retryAt: 11 }), /挤出/);
  assert.match(describeWitness({ kind: 'schedule', expiresAt: 10, attemptIndex: 1, attemptAt: 20 }), /过期/);
  assert.equal(describeWitness(null), null);
});
