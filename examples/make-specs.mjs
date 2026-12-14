// 生成 examples/specs/*.json。每个夹具只负责触发一条规则（能隔离就隔离）。
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'specs');
mkdirSync(DIR, { recursive: true });

const base = {
  store: { ttlMs: '24h', capacity: 2_000_000, sweepIntervalMs: '1m', writeDelayMs: '20ms', reuse: false },
  clock: { source: 'wall', skewMs: '2s' },
  traffic: { arrivalsPerSecond: 200 },
  retry: { maxAttempts: 5, baseDelayMs: '30s', factor: 2, capDelayMs: '1m', jitter: 'full', attemptTimeoutMs: '10s' },
  ordering: 'reserve-commit',
  releaseOnFailure: true,
  targetSurvival: 0.999999,
};

function spec(name, patch) {
  return { name, ...structuredClone(base), ...patch };
}

const specs = {
  'safe.json': spec('safe-checkout'),
  'short-ttl.json': spec('short-ttl', {
    store: { ...base.store, ttlMs: '1m', capacity: 1_000_000, sweepIntervalMs: 0 },
    traffic: { arrivalsPerSecond: 10 },
    retry: { maxAttempts: 6, baseDelayMs: '10s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '5s' },
  }),
  'unbounded.json': spec('unbounded-retry', {
    store: { ...base.store, ttlMs: '1h', capacity: 1_000_000 },
    traffic: { arrivalsPerSecond: 1 },
    retry: { maxAttempts: null, baseDelayMs: '1s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '1s' },
  }),
  'thin-margin.json': spec('thin-margin', {
    store: { ...base.store, ttlMs: '5m', capacity: 1_000_000, sweepIntervalMs: 0 },
    traffic: { arrivalsPerSecond: 1 },
    retry: { maxAttempts: 3, baseDelayMs: '1m', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '10s' },
  }),
  'skew.json': spec('clock-skew', {
    store: { ...base.store, ttlMs: '1m', capacity: 1_000_000, sweepIntervalMs: 0, writeDelayMs: 0 },
    clock: { source: 'wall', skewMs: '40s' },
    traffic: { arrivalsPerSecond: 1 },
    retry: { maxAttempts: 2, baseDelayMs: '5s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '5s' },
  }),
  'write-delay.json': spec('write-delay', {
    store: { ...base.store, ttlMs: '1m', capacity: 1_000_000, sweepIntervalMs: 0, writeDelayMs: '8s' },
    clock: { source: 'wall', skewMs: 0 },
    traffic: { arrivalsPerSecond: 1 },
    retry: { maxAttempts: 2, baseDelayMs: '10s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '5s' },
  }),
  'overlap.json': spec('overlap', {
    store: { ...base.store, ttlMs: '1h', capacity: 1_000_000, sweepIntervalMs: 0, writeDelayMs: 0 },
    clock: { source: 'wall', skewMs: 0 },
    traffic: { arrivalsPerSecond: 1 },
    retry: { maxAttempts: 3, baseDelayMs: '5s', factor: 1, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '30s' },
  }),
  'slow-sweeper.json': spec('slow-sweeper', {
    store: { ...base.store, ttlMs: '1m', capacity: 1_000_000, sweepIntervalMs: '20s', writeDelayMs: 0 },
    clock: { source: 'wall', skewMs: 0 },
    traffic: { arrivalsPerSecond: 1 },
    retry: { maxAttempts: 2, baseDelayMs: '5s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '1s' },
  }),
  'capacity-small.json': spec('capacity-small', {
    store: { ...base.store, ttlMs: '24h', capacity: 1_000, sweepIntervalMs: 0, writeDelayMs: 0 },
    clock: { source: 'wall', skewMs: 0 },
    traffic: { arrivalsPerSecond: 1200 },
    retry: { maxAttempts: 2, baseDelayMs: '1s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '1s' },
  }),
  'capacity-missing.json': spec('capacity-missing', {
    store: { ...base.store, capacity: null },
  }),
  'rate-missing.json': spec('rate-missing', {
    store: { ...base.store, capacity: 1_000_000 },
    traffic: { arrivalsPerSecond: null },
  }),
  'reuse.json': spec('reuse-keys', {
    store: { ...base.store, capacity: 1_000_000, reuse: true },
  }),
  'capacity-thin.json': spec('capacity-thin', {
    store: { ...base.store, ttlMs: '1h', capacity: 10_000, sweepIntervalMs: 0, writeDelayMs: 0 },
    clock: { source: 'wall', skewMs: 0 },
    traffic: { arrivalsPerSecond: 4755 },
    retry: { maxAttempts: 2, baseDelayMs: '2s', factor: 2, capDelayMs: null, jitter: 'none', attemptTimeoutMs: '1s' },
  }),
  'effect-then-record.json': spec('effect-then-record', { ordering: 'effect-then-record' }),
  'no-release.json': spec('no-release', { releaseOnFailure: false }),
  'commit-before-effect.json': spec('commit-before-effect', { ordering: 'commit-before-effect' }),
};

for (const [file, value] of Object.entries(specs)) {
  writeFileSync(join(DIR, file), `${JSON.stringify(value, null, 2)}\n`);
}
console.log(`写入 ${Object.keys(specs).length} 个夹具到 ${DIR}`);
