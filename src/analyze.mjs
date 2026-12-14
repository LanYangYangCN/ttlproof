// 把 spec 变成「事实 + 发现 + 结论」。
//
// 三层事实各自独立：窗口（时间）、容量（空间）、顺序（因果）。
// 任何一层算不出来都单独记 unknown，不折叠进另外两层。

import { attemptOffsets, horizonMs, minGapMs } from './retry.mjs';
import { coverage } from './window.mjs';
import { evictionProbability, requiredCapacity, expectedOccupancy } from './occupancy.mjs';
import { classifyOrdering } from './ordering.mjs';
import { buildWitness, verifyWitness, describeWitness } from './witness.mjs';
import { runSimulation, poissonArrivals } from './simulate.mjs';
import { compareRates } from './crosscheck.mjs';
import { RULES } from './rules.mjs';
import { verdictOf, exitCodeOf } from './verdict.mjs';
import { formatDuration, formatCount } from './units.mjs';

const MAX_LAMBDA = 1e7;

function rule(code) {
  const r = RULES.find((x) => x.code === code);
  if (!r) throw new Error(`未定义的规则 ${code}`);
  return r;
}

function finding(code, detail, data = {}) {
  const r = rule(code);
  return { code, severity: r.severity, title: r.title, detail, data };
}

export function formatProbability(p) {
  if (!Number.isFinite(p)) return String(p);
  if (p === 0) return '0';
  if (p < 1e-3) return p.toExponential(2);
  return `${(p * 100).toFixed(2)}%`;
}

export function analyze(spec, { verify = false, requests = 20_000, seed = 7 } = {}) {
  const offsets = attemptOffsets(spec.retry);
  const horizon = horizonMs(spec.retry);
  const cov = coverage(spec.store, spec.clock, spec.retry, horizon, offsets);
  const findings = [];

  if (horizon === null) {
    findings.push(finding('W003', 'maxAttempts=null：最坏跨度是无穷，任何有限 TTL 都覆盖不了'));
  } else if (cov.reason === 'short') {
    findings.push(
      finding(
        'W001',
        `记录在 ${formatDuration(cov.expiresAt)} 过期（TTL ${formatDuration(spec.store.ttlMs)} − 偏差 ${formatDuration(spec.clock.skewMs)}），最后一次尝试开始于 ${formatDuration(horizon)}`,
        { expiresAt: cov.expiresAt, horizon },
      ),
    );
  }

  if (cov.reason === 'invisible-window') {
    findings.push(
      finding(
        'W005',
        `记录在 ${formatDuration(cov.visibleAt)} 才可见，第 1 次重试在 ${formatDuration(cov.firstRetry)} 就到了`,
        { visibleAt: cov.visibleAt, firstRetry: cov.firstRetry },
      ),
    );
  } else if (spec.store.writeDelayMs > spec.store.ttlMs / 10) {
    findings.push(
      finding(
        'W005',
        `写入延迟 ${formatDuration(spec.store.writeDelayMs)} 超过 TTL 的 1/10（${formatDuration(spec.store.ttlMs)}）`,
      ),
    );
  }

  if (cov.covered && cov.margin < 2) {
    findings.push(
      finding('W002', `余量只有 ${cov.margin.toFixed(2)}×（保留 ${formatDuration(cov.expiresAt)} / 需要 ${formatDuration(horizon)}）`),
    );
  }

  if (spec.clock.skewMs >= spec.store.ttlMs / 2) {
    findings.push(
      finding('W004', `时钟偏差 ${formatDuration(spec.clock.skewMs)} 已达到 TTL 的一半（${formatDuration(spec.store.ttlMs)}）`),
    );
  }

  const gap = minGapMs(spec.retry);
  if (gap !== null && spec.retry.attemptTimeoutMs > gap) {
    findings.push(
      finding(
        'W006',
        `单次尝试超时 ${formatDuration(spec.retry.attemptTimeoutMs)} 超过相邻两次尝试的间隔 ${formatDuration(gap)}`,
      ),
    );
  }

  if (spec.store.sweepIntervalMs > spec.store.ttlMs / 10 && spec.store.capacity !== null) {
    findings.push(
      finding(
        'W007',
        `清扫周期 ${formatDuration(spec.store.sweepIntervalMs)} 超过 TTL 的 1/10，过期记录在清扫前仍占槽位`,
      ),
    );
  }

  const capacity = {
    state: 'unknown',
    reason: 'missing-capacity',
    lambda: null,
    windowMs: null,
    evictionProbability: null,
    required: null,
    declared: spec.store.capacity,
  };

  if (spec.store.capacity === null) {
    findings.push(finding('W011', 'store.capacity 为 null，无法判断是否发生提前驱逐'));
  } else if (spec.traffic.arrivalsPerSecond === null) {
    findings.push(finding('W012', 'traffic.arrivalsPerSecond 为 null，无法算出窗口内有多少条记录'));
  } else if (spec.store.reuse) {
    findings.push(finding('W013', 'store.reuse=true：键会被复用，LRU 与 FIFO 不再等价，概率模型不适用'));
  } else {
    // 过期记录在下次清扫前仍占槽位，所以容量窗口要加上半个清扫周期（平均滞留）。
    const liveWindow = Math.min(spec.store.ttlMs, horizon ?? spec.store.ttlMs);
    const windowMs = liveWindow + spec.store.sweepIntervalMs / 2;
    const lambda = expectedOccupancy(spec.traffic.arrivalsPerSecond, windowMs);
    if (lambda > MAX_LAMBDA) {
      findings.push(finding('W015', `窗口内记录数 ${formatCount(lambda)} 超过精确计算上限 ${formatCount(MAX_LAMBDA)}`));
      capacity.reason = 'too-large';
      capacity.lambda = lambda;
      capacity.windowMs = windowMs;
    } else {
      const target = 1 - spec.targetSurvival;
      const p = evictionProbability(spec.store.capacity, lambda);
      const required = requiredCapacity(spec.targetSurvival, lambda);
      Object.assign(capacity, {
        state: p > target ? 'evicted' : 'sufficient',
        reason: p > target ? 'over-target' : 'within-target',
        lambda,
        windowMs,
        evictionProbability: p,
        required,
      });
      if (p > target) {
        findings.push(
          finding(
            'W010',
            `窗口 ${formatDuration(windowMs)} 内约 ${formatCount(lambda)} 条记录，容量 ${formatCount(spec.store.capacity)}；驱逐概率 ${formatProbability(p)} > 目标 ${formatProbability(target)}，需要 ${formatCount(required)} 槽`,
            { lambda, evictionProbability: p, required, declared: spec.store.capacity },
          ),
        );
      } else if (p > target / 10) {
        findings.push(
          finding('W014', `驱逐概率 ${formatProbability(p)} 已接近目标上限 ${formatProbability(target)}`),
        );
      }
    }
  }

  const ordering = classifyOrdering(spec.ordering, spec.releaseOnFailure);
  if (ordering.state === 'unprotected') findings.push(finding('W020', ordering.reason));
  if (ordering.state === 'stuck') findings.push(finding('W021', ordering.reason));
  if (ordering.state === 'lost') findings.push(finding('W022', ordering.reason));

  const facts = { offsets, horizonMs: horizon, coverage: cov, capacity, ordering };

  let witness = buildWitness(spec, facts);
  let witnessCheck = verifyWitness(spec, facts, witness);
  if (witness && witnessCheck && !witnessCheck.skipped && !witnessCheck.reproduced) {
    const supported = witness.kind === 'capacity' ? 'W010' : cov.reason === 'unbounded' ? 'W003' : cov.reason === 'invisible-window' ? 'W005' : 'W001';
    const idx = findings.findIndex((f) => f.code === supported);
    if (idx !== -1) findings.splice(idx, 1);
    findings.push(finding('W032', `反例未复现（原结论 ${supported} 已撤回）：${witnessCheck.note}`));
    witness = null;
  }

  let crosscheck = null;
  if (verify) {
    const predicted = !cov.covered
      ? 1
      : capacity.state === 'sufficient' || capacity.state === 'evicted'
        ? capacity.evictionProbability
        : null;
    if (predicted === null) {
      crosscheck = { state: 'inconclusive', reason: 'no-prediction' };
    } else {
      const rate = spec.traffic.arrivalsPerSecond;
      if (rate === null) {
        crosscheck = { state: 'inconclusive', reason: 'no-rate' };
      } else {
        const arrivals = poissonArrivals(rate, requests, seed);
        const span = arrivals[arrivals.length - 1];
        const warm = horizon ?? 0;
        const cohort = { from: warm, to: span - warm };
        if (cohort.to <= cohort.from) {
          crosscheck = { state: 'inconclusive', reason: 'window', horizonMs: warm, spanMs: span };
        } else {
          const sim = runSimulation({
            arrivals,
            offsets,
            capacity: spec.store.capacity ?? Number.POSITIVE_INFINITY,
            ttlMs: Math.max(1, cov.retentionMs),
            writeDelayMs: spec.store.writeDelayMs,
            cohort,
          });
          const cmp = compareRates(predicted, sim.duplicateRequests, sim.cohort);
          crosscheck = { ...cmp, predicted, observed: sim.duplicateRate, requests: sim.cohort, evictions: sim.evictions };
          if (cmp.state === 'disagree') {
            findings.push(
              finding(
                'W030',
                `解析预测 ${formatProbability(predicted)}，模拟观测 ${formatProbability(sim.duplicateRate)}（n=${sim.cohort}，区间 [${formatProbability(cmp.interval[0])}, ${formatProbability(cmp.interval[1])}]）`,
              ),
            );
          } else if (cmp.state === 'inconclusive' && cmp.reason === 'sample') {
            findings.push(
              finding(
                'W031',
                `预测 ${formatProbability(predicted)} × ${sim.cohort} = ${cmp.expected.toFixed(1)} < 5，样本不足以验证`,
              ),
            );
          }
        }
      }
    }
  }

  findings.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const verdict = verdictOf(findings);
  return {
    spec,
    facts,
    findings,
    verdict,
    exitCode: exitCodeOf(verdict),
    witness: witness ? { ...witness, description: describeWitness(witness), check: witnessCheck } : null,
    crosscheck,
  };
}
