// 结论与退出码。纯叶子（只依赖规则表）。
//
// 四条结论四个语义：
//   safe     全部证据成立
//   at-risk  只有警告，没有反例
//   unsafe   有可执行反例（错误级）
//   unknown  有事实算不出来 —— 不能折叠进 safe
//
// 优先级：error > unknown > warn。已证伪的缺陷比「某处没算」更确定，
// 所以 unsafe 盖过 unknown；反过来把 unknown 压成 safe 是不允许的。

import { RULES } from './rules.mjs';

export const VERDICTS = {
  SAFE: 'safe',
  AT_RISK: 'at-risk',
  UNSAFE: 'unsafe',
  UNKNOWN: 'unknown',
};

export const EXIT_CODES = {
  safe: 0,
  'at-risk': 1,
  unsafe: 1,
  unknown: 3,
  usage: 2,
};

export const SEVERITY_LABEL = {
  error: '错误',
  warn: '警告',
  info: '提示',
  unknown: '未知',
};

export const VERDICT_LABEL = {
  safe: '安全',
  'at-risk': '有风险',
  unsafe: '不安全',
  unknown: '未知',
};

const RANK = { info: 0, warn: 1, unknown: 2, error: 3 };

export const ABSTAIN_CODES = new Set(RULES.filter((r) => r.severity === 'unknown').map((r) => r.code));

export function worstSeverity(findings) {
  let worst = 'info';
  for (const f of findings) {
    if (RANK[f.severity] > RANK[worst]) worst = f.severity;
  }
  return worst;
}

export function verdictOf(findings) {
  const worst = worstSeverity(findings);
  if (worst === 'error') return VERDICTS.UNSAFE;
  if (worst === 'unknown') return VERDICTS.UNKNOWN;
  if (worst === 'warn') return VERDICTS.AT_RISK;
  return VERDICTS.SAFE;
}

export function exitCodeOf(verdict) {
  const code = EXIT_CODES[verdict];
  if (code === undefined) throw new Error(`未知结论：${verdict}`);
  return code;
}
