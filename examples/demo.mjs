#!/usr/bin/env node
// 16 个夹具跑一遍，把结论矩阵断言下来。
//
// 这个脚本的意义不是「打印一堆输出」，而是**把预期写死再跑**：
// 夹具的结论一旦被改动（改了阈值、改了语义、删了一条规则），
// 这里会立刻红，而不是等用户发现「怎么昨天是 unsafe 今天是 safe」。
//
// 判据是枚举值，不是「非空 / length>0」——见 README 的规则表。

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalizeSpec } from '../src/spec.mjs';
import { analyze } from '../src/analyze.mjs';
import { padEnd } from '../src/text.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPECS = join(ROOT, 'examples', 'specs');

// 预期矩阵。左侧是夹具名，右侧是结论 + 必须出现的发现码。
// 顺序也有意义：W001 应该排在 W002 前面（同一份数据推出，按因果排）。
const EXPECTED = {
  safe: { verdict: 'safe', codes: [] },
  'thin-margin': { verdict: 'at-risk', codes: ['W002'] },
  'short-ttl': { verdict: 'unsafe', codes: ['W001'] },
  unbounded: { verdict: 'unsafe', codes: ['W003'] },
  skew: { verdict: 'at-risk', codes: ['W004'] },
  'write-delay': { verdict: 'at-risk', codes: ['W005'] },
  overlap: { verdict: 'unsafe', codes: ['W006'] },
  'slow-sweeper': { verdict: 'at-risk', codes: ['W007'] },
  'capacity-small': { verdict: 'unsafe', codes: ['W010'] },
  'capacity-missing': { verdict: 'unknown', codes: ['W011'] },
  'rate-missing': { verdict: 'unknown', codes: ['W012'] },
  reuse: { verdict: 'unknown', codes: ['W013'] },
  'capacity-thin': { verdict: 'at-risk', codes: ['W014'] },
  'effect-then-record': { verdict: 'unsafe', codes: ['W020'] },
  'no-release': { verdict: 'at-risk', codes: ['W021'] },
  'commit-before-effect': { verdict: 'unsafe', codes: ['W022'] },
};

const failures = [];
function check(label, ok, detail) {
  if (!ok) failures.push(`${label}：${detail}`);
  return ok;
}

function load(name) {
  const raw = JSON.parse(readFileSync(join(SPECS, `${name}.json`), 'utf8'));
  return normalizeSpec(raw);
}

const names = readdirSync(SPECS)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .sort();

console.log('结论矩阵');
console.log('─'.repeat(78));
console.log(`  ${padEnd('夹具', 22)} ${padEnd('结论', 9)} ${padEnd('退出码', 7)} 第一条发现`);

for (const name of names) {
  const want = EXPECTED[name];
  if (!check(name, want !== undefined, '夹具没有写进 EXPECTED，新夹具必须显式登记预期')) continue;

  const result = analyze(load(name));
  const codes = result.findings.map((f) => f.code);
  const first = result.findings[0];

  check(name, result.verdict === want.verdict, `结论 ${result.verdict} ≠ 预期 ${want.verdict}`);
  for (const code of want.codes) {
    check(name, codes.includes(code), `缺少 ${code}（实际 ${codes.join(',') || '无'}）`);
  }
  // 反向也要成立：没登记的码不许偷偷出现，否则「多报一条」会被当成正常。
  for (const code of codes) {
    check(name, want.codes.includes(code), `多出未登记的 ${code}`);
  }

  console.log(
    `  ${padEnd(name, 22)} ${padEnd(result.verdict, 9)} ${padEnd(String(result.exitCode), 7)} ${first ? `${first.code} ${first.title}` : '—'}`,
  );
}

// 三个只靠单次 analyze 看不出来的性质。
console.log('');
console.log('性质');
console.log('─'.repeat(78));

{
  // 1. 双实现互证：解析式与离散事件模拟必须落在同一侧。
  const r = analyze(load('capacity-small'), { verify: true });
  const ok = r.crosscheck && r.crosscheck.state === 'consistent';
  check('互证', ok, `capacity-small 的 crosscheck 是 ${JSON.stringify(r.crosscheck?.state)}，预期 consistent`);
  console.log(`  ${padEnd('互证一致', 22)} 解析 ${(r.crosscheck.predicted * 100).toFixed(2)}% vs 模拟 ${(r.crosscheck.observed * 100).toFixed(2)}%（n=${r.crosscheck.requests}）`);
}

{
  // 2. 观测窗口短于重试跨度时必须显式说「没法验」，不能返回「一致」。
  const r = analyze(load('safe'), { verify: true });
  const ok = r.crosscheck && r.crosscheck.state === 'inconclusive' && r.crosscheck.reason === 'window';
  check('窗口不足', ok, `safe 的 crosscheck 是 ${JSON.stringify(r.crosscheck)}，预期 inconclusive/window`);
  console.log(`  ${padEnd('样本不足要弃权', 22)} ${r.crosscheck.reason}：观测 ${Math.round(r.crosscheck.spanMs / 1000)}s < 2×重试跨度 ${Math.round(r.crosscheck.horizonMs / 1000)}s`);
}

{
  // 3. 反例必须真跑过。这不是「构造了一个时间线」，是模拟里确实执行了两次。
  const r = analyze(load('short-ttl'));
  const ok = r.witness && r.witness.check && r.witness.check.reproduced === true && r.witness.check.duplicates >= 1;
  check('反例复现', ok, `short-ttl 的 witness 复现结果是 ${JSON.stringify(r.witness?.check)}`);
  console.log(`  ${padEnd('反例真跑过', 22)} ${r.witness.check.duplicates} 次重复执行`);
}

{
  // 4. 弃权不能被折叠成安全。这是整个工具最容易退化的地方。
  const r = analyze(load('capacity-missing'));
  const ok = r.verdict === 'unknown' && r.exitCode === 3 && r.exitCode !== 0;
  check('弃权不折叠', ok, `capacity-missing 是 ${r.verdict}/${r.exitCode}，预期 unknown/3`);
  console.log(`  ${padEnd('算不出来 ≠ 没问题', 22)} unknown → 退出码 ${r.exitCode}`);
}

console.log('');
if (failures.length === 0) {
  console.log(`${names.length} 个夹具的结论全部符合预期，4 条性质成立`);
  console.log('退出码 0');
} else {
  for (const f of failures) console.log(`FAIL  ${f}`);
  console.log('');
  console.log(`${failures.length} 项不符`);
  console.log('退出码 1');
  process.exitCode = 1;
}
