// spec 归一化与校验。纯叶子。
//
// 严格拒绝未知字段：把 `ttl` 写成 `ttlMs` 的笔误如果被静默忽略，
// 工具会拿默认值算出一个「安全」的结论 —— 这比报错危险得多。

import { parseDuration, UnitError } from './units.mjs';

export class SpecError extends Error {}

const TOP_KEYS = new Set([
  'name',
  'store',
  'clock',
  'traffic',
  'retry',
  'ordering',
  'releaseOnFailure',
  'targetSurvival',
]);

export const ORDERING_MODES = ['reserve-commit', 'effect-then-record', 'commit-before-effect', 'record-only'];
export const JITTER_MODES = ['none', 'full', 'equal'];
export const CLOCK_SOURCES = ['wall', 'monotonic'];

function fail(path, msg) {
  throw new SpecError(`${path}: ${msg}`);
}

function object(value, path, allowed) {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path, '必须是对象');
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${path}.${key}`, `未知字段（可用：${[...allowed].join(', ')}）`);
  }
  return value;
}

function bool(value, path, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(path, `必须是 true/false，收到 ${JSON.stringify(value)}`);
  return value;
}

function positiveInt(value, path, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) fail(path, `必须是 ≥1 的整数，收到 ${JSON.stringify(value)}`);
  return value;
}

function duration(value, path, fallback) {
  if (value === undefined || value === null) return fallback;
  try {
    return parseDuration(value, path);
  } catch (err) {
    if (err instanceof UnitError) fail(path, err.message);
    throw err;
  }
}

function ratio(value, path, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value >= 1) {
    fail(path, `必须在 (0,1) 之间，收到 ${JSON.stringify(value)}`);
  }
  return value;
}

export function normalizeSpec(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SpecError('spec 必须是 JSON 对象');
  }
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.has(key)) fail(key, `未知顶层字段（可用：${[...TOP_KEYS].join(', ')}）`);
  }

  const storeRaw = object(raw.store, 'store', new Set(['ttlMs', 'capacity', 'sweepIntervalMs', 'writeDelayMs', 'reuse']));

  const ttlMs = duration(storeRaw.ttlMs, 'store.ttlMs', undefined);
  if (ttlMs === undefined) fail('store.ttlMs', '必须给出');
  if (ttlMs !== undefined && ttlMs <= 0) fail('store.ttlMs', '必须大于 0');

  let capacity = null;
  if (storeRaw.capacity !== undefined && storeRaw.capacity !== null) {
    if (!Number.isInteger(storeRaw.capacity) || storeRaw.capacity < 1) {
      fail('store.capacity', `必须是 ≥1 的整数或 null，收到 ${JSON.stringify(storeRaw.capacity)}`);
    }
    capacity = storeRaw.capacity;
  }

  const clockRaw = object(raw.clock, 'clock', new Set(['source', 'skewMs']));
  const source = clockRaw.source ?? 'wall';
  if (!CLOCK_SOURCES.includes(source)) fail('clock.source', `必须是 ${CLOCK_SOURCES.join(' / ')}`);

  const trafficRaw = object(raw.traffic, 'traffic', new Set(['arrivalsPerSecond']));
  let rate = null;
  if (trafficRaw.arrivalsPerSecond !== undefined && trafficRaw.arrivalsPerSecond !== null) {
    const r = trafficRaw.arrivalsPerSecond;
    if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0) {
      fail('traffic.arrivalsPerSecond', `必须是 >0 的有限数字或 null，收到 ${JSON.stringify(r)}`);
    }
    rate = r;
  }

  const retryRaw = object(
    raw.retry,
    'retry',
    new Set(['maxAttempts', 'baseDelayMs', 'factor', 'capDelayMs', 'jitter', 'attemptTimeoutMs']),
  );
  let maxAttempts = 1;
  if (retryRaw.maxAttempts === null) maxAttempts = null;
  else if (retryRaw.maxAttempts !== undefined) maxAttempts = positiveInt(retryRaw.maxAttempts, 'retry.maxAttempts', 1);

  let factor = 2;
  if (retryRaw.factor !== undefined) {
    const f = retryRaw.factor;
    if (typeof f !== 'number' || !Number.isFinite(f) || f < 1) {
      fail('retry.factor', `必须是 ≥1 的有限数字，收到 ${JSON.stringify(f)}`);
    }
    factor = f;
  }

  const jitter = retryRaw.jitter ?? 'none';
  if (!JITTER_MODES.includes(jitter)) fail('retry.jitter', `必须是 ${JITTER_MODES.join(' / ')}`);

  const ordering = raw.ordering ?? 'reserve-commit';
  if (!ORDERING_MODES.includes(ordering)) fail('ordering', `必须是 ${ORDERING_MODES.join(' / ')}`);

  return {
    name: typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : 'unnamed',
    store: {
      ttlMs,
      capacity,
      sweepIntervalMs: duration(storeRaw.sweepIntervalMs, 'store.sweepIntervalMs', 0),
      writeDelayMs: duration(storeRaw.writeDelayMs, 'store.writeDelayMs', 0),
      reuse: bool(storeRaw.reuse, 'store.reuse', false),
    },
    clock: {
      source,
      skewMs: duration(clockRaw.skewMs, 'clock.skewMs', 0),
    },
    traffic: { arrivalsPerSecond: rate },
    retry: {
      maxAttempts,
      baseDelayMs: duration(retryRaw.baseDelayMs, 'retry.baseDelayMs', 0),
      factor,
      capDelayMs: duration(retryRaw.capDelayMs, 'retry.capDelayMs', null),
      jitter,
      attemptTimeoutMs: duration(retryRaw.attemptTimeoutMs, 'retry.attemptTimeoutMs', 0),
    },
    ordering,
    releaseOnFailure: bool(raw.releaseOnFailure, 'releaseOnFailure', true),
    targetSurvival: ratio(raw.targetSurvival, 'targetSurvival', 0.999),
  };
}
