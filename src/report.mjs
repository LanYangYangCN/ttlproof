// 文本报告。所有结论必须能在屏幕上找到对应的那一行。

import { padEnd, displayWidth } from './text.mjs';
import { formatDuration, formatCount } from './units.mjs';
import { formatProbability } from './analyze.mjs';
import { VERDICT_LABEL, SEVERITY_LABEL, EXIT_CODES } from './verdict.mjs';

const ORDERING_LABEL = {
  protected: '预留 → 执行 → 提交，失败释放预留',
  unprotected: '先执行副作用，后写记录',
  stuck: '记录会把重试挡住',
  lost: '先标记完成，后执行副作用',
};

const NEXT_STEP = {
  W001: '把 TTL 提到覆盖最坏跨度，或减少重试次数 / 退避上限',
  W002: '把 TTL 再放大一倍，留出余量',
  W003: '给 retry.maxAttempts 设一个上限',
  W004: '把时钟偏差压到 TTL 的 1/10 以内，或改用单调时钟',
  W005: '先写记录再执行副作用，或让写入同步可见',
  W006: '单次尝试超时必须短于 TTL',
  W007: '缩短清扫周期，或按「TTL + 清扫周期」规划容量',
  W010: '把容量提到所需槽位以上，或缩短 TTL / 降低到达率',
  W011: '声明 store.capacity（没有容量上限就写 null 之外的真实值）',
  W012: '声明 traffic.arrivalsPerSecond',
  W013: '键被复用时不能只看 TTL，需要按访问分布单独评估',
  W014: '容量再留一个数量级余量',
  W015: '缩短 TTL 或降低到达率，把窗口内记录数降到 1e7 以下',
  W020: '改成 reserve-commit：先写预留，再执行，最后提交',
  W021: '打开 releaseOnFailure，失败时释放预留',
  W022: '改成 reserve-commit：先预留，成功后再提交',
  W030: '两份实现互相否定，先不要相信任何一份结论',
  W031: '提高 --requests，或明确接受「未被模拟验证」',
  W032: '反例没能复现，这份报告不可信',
};

function factsLines(result) {
  const { facts, spec } = result;
  const cov = facts.coverage;
  const lines = [];
  if (cov.reason === 'unbounded') {
    lines.push(`窗口  保留 ${formatDuration(cov.retentionMs)} · 重试次数无上限 · 需要 ∞`);
  } else {
    lines.push(
      `窗口  保留 ${formatDuration(cov.retentionMs)} · 记录在 ${formatDuration(cov.expiresAt)} 过期 · 需要 ${formatDuration(cov.needMs)} · 余量 ${Number.isFinite(cov.margin) ? `${cov.margin.toFixed(2)}×` : '∞'}`,
    );
  }
  const cap = facts.capacity;
  if (cap.state === 'unknown') {
    lines.push(`容量  未知（${cap.reason}）`);
  } else {
    lines.push(
      `容量  窗口 ${formatDuration(cap.windowMs)} · 约 ${formatCount(cap.lambda)} 条 · 容量 ${formatCount(cap.declared)} · 驱逐概率 ${formatProbability(cap.evictionProbability)} · 需要 ${formatCount(cap.required)} 槽`,
    );
  }
  lines.push(`顺序  ${ORDERING_LABEL[facts.ordering.state] ?? facts.ordering.state}`);
  if (spec.clock.skewMs > 0) lines.push(`时钟  偏差 ${formatDuration(spec.clock.skewMs)}（${spec.clock.source === 'wall' ? '墙钟' : '单调时钟'}）`);
  return lines;
}

export function renderText(result) {
  const { spec, findings, verdict, exitCode, witness } = result;
  const out = [];
  out.push(`ttlproof · ${spec.name}`);
  out.push('─'.repeat(64));
  out.push(`结论  ${VERDICT_LABEL[verdict]}（${verdict}）  退出码 ${exitCode}`);
  out.push('');
  out.push('事实');
  for (const line of factsLines(result)) out.push(`  ${line}`);

  out.push('');
  if (findings.length === 0) {
    out.push('发现  0 条');
  } else {
    out.push(`发现（${findings.length}）`);
    for (const f of findings) {
      out.push(`  ${f.code}  ${padEnd(SEVERITY_LABEL[f.severity], 4)}  ${f.title}`);
      out.push(`        ${f.detail}`);
    }
  }

  if (witness) {
    out.push('');
    out.push(`反例（${witness.check?.reproduced ? '已复现' : '未执行'}）`);
    out.push(`  ${witness.description}`);
    if (witness.check?.reproduced) out.push(`  模拟：${witness.check.duplicates} 次重复执行`);
    else if (witness.check?.note) out.push(`  ${witness.check.note}`);
  }

  if (result.crosscheck) {
    const c = result.crosscheck;
    out.push('');
    out.push('互证');
    if (c.state === 'inconclusive') {
      if (c.reason === 'window') out.push(`  观测窗口 ${formatDuration(c.spanMs)} 短于重试跨度 ${formatDuration(c.horizonMs)}，模拟无法覆盖`);
      else out.push(`  样本不足（${c.reason}），解析结论未被模拟验证`);
    } else out.push(`  解析 ${formatProbability(c.predicted)} vs 模拟 ${formatProbability(c.observed)}（n=${c.requests}）→ ${c.state === 'consistent' ? '一致' : '不一致'}`);
  }

  if (findings.length > 0) {
    out.push('');
    out.push('下一步');
    const seen = new Set();
    for (const f of findings) {
      const step = NEXT_STEP[f.code];
      if (!step || seen.has(step)) continue;
      seen.add(step);
      out.push(`  · ${step}`);
    }
  }

  out.push('');
  out.push(`退出码 ${exitCode}（${verdict === 'safe' ? '全部证据成立' : verdict === 'unknown' ? '有事实算不出来' : verdict === 'unsafe' ? '有可执行反例' : '只有警告'}）`);
  return out.join('\n');
}

export function renderJson(result) {
  return JSON.stringify(
    {
      name: result.spec.name,
      verdict: result.verdict,
      exitCode: result.exitCode,
      facts: result.facts,
      findings: result.findings,
      witness: result.witness,
      crosscheck: result.crosscheck,
    },
    null,
    2,
  );
}

export function renderAttempts(result) {
  const { spec, facts } = result;
  const out = [];
  out.push(`${spec.name} · 重试时间轴`);
  out.push('─'.repeat(64));
  out.push(`  #  开始        该次结束    状态`);
  const offsets = facts.offsets ?? [];
  for (let i = 0; i < offsets.length; i += 1) {
    const end = offsets[i] + spec.retry.attemptTimeoutMs;
    let state = '记录可见';
    if (facts.coverage.reason === 'invisible-window' && i === 1) state = '记录还不可见 → 重复';
    else if (offsets[i] > facts.coverage.expiresAt) state = '开始时记录已过期 → 重复';
    out.push(`  ${String(i + 1).padStart(2)}  ${padEnd(formatDuration(offsets[i]), 10)}  ${padEnd(formatDuration(end), 10)}  ${state}`);
  }
  out.push('');
  out.push(`最坏跨度 = 到最后一次尝试「开始」为止的退避之和 = ${formatDuration(facts.horizonMs ?? Number.POSITIVE_INFINITY)}`);
  out.push(`记录有效期 = TTL ${formatDuration(spec.store.ttlMs)} − 时钟偏差 ${formatDuration(spec.clock.skewMs)} = ${formatDuration(facts.coverage.retentionMs)}`);
  out.push(`记录过期时刻 = 写入延迟 ${formatDuration(spec.store.writeDelayMs)} + 有效期 = ${formatDuration(facts.coverage.expiresAt)}`);
  return out.join('\n');
}

export function renderCapacity(result) {
  const { facts, spec } = result;
  const out = [];
  out.push(`${spec.name} · 容量`);
  out.push('─'.repeat(64));
  if (facts.capacity.state === 'unknown') {
    out.push(`  未知（${facts.capacity.reason}）`);
    return out.join('\n');
  }
  out.push(`  容量窗口        ${formatDuration(facts.capacity.windowMs)}（min(TTL, 最坏跨度) + 清扫周期/2）`);
  out.push(`  窗口内记录数    ${formatCount(facts.capacity.lambda)}（到达率 × 窗口）`);
  out.push(`  声明容量        ${formatCount(facts.capacity.declared)}`);
  out.push(`  需要容量        ${formatCount(facts.capacity.required)}（存活率 ${spec.targetSurvival}）`);
  out.push(`  驱逐概率        ${formatProbability(facts.capacity.evictionProbability)}`);
  out.push('');
  out.push(`结论  ${facts.capacity.state === 'sufficient' ? '容量足够' : '容量不足'}  退出码 ${facts.capacity.state === 'sufficient' ? 0 : 1}`);
  return out.join('\n');
}

export function renderRules(rules) {
  const out = [];
  out.push('规则表');
  out.push('─'.repeat(64));
  let lastGroup = null;
  for (const r of rules) {
    const group = r.code.slice(0, 2);
    if (group !== lastGroup) {
      out.push('');
      lastGroup = group;
    }
    out.push(`  ${r.code}  ${padEnd(SEVERITY_LABEL[r.severity], 4)}  ${r.title}`);
  }
  out.push('');
  out.push(`共 ${rules.length} 条；退出码 ${EXIT_CODES.safe} 安全 / ${EXIT_CODES['at-risk']} 有风险或不安全 / ${EXIT_CODES.usage} 用法错误 / ${EXIT_CODES.unknown} 未知`);
  return out.join('\n');
}

export function renderUsage(version) {
  return [
    `ttlproof ${version} — 证明去重记录能活过每一次重试`,
    '',
    '用法',
    '  ttlproof check <spec.json> [--json] [--verify] [--requests N]',
    '  ttlproof witness <spec.json>',
    '  ttlproof capacity <spec.json>',
    '  ttlproof explain <spec.json>',
    '  ttlproof rules',
    '  ttlproof init [path]',
    '',
    '退出码',
    '  0  全部证据成立（或命令本身成功）',
    '  1  有可执行反例 / 只有警告 / 容量不足',
    '  2  用法错误、spec 不合法',
    '  3  有事实算不出来（弃权），或反例未复现',
  ].join('\n');
}

export function widthOfTable(lines) {
  return Math.max(...lines.map((l) => displayWidth(l)));
}
