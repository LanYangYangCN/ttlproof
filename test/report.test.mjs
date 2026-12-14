import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../src/analyze.mjs';
import { normalizeSpec } from '../src/spec.mjs';
import { renderText, renderJson, renderCapacity, renderAttempts, renderRules, renderUsage } from '../src/report.mjs';
import { RULES } from '../src/rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(name) {
  return analyze(normalizeSpec(JSON.parse(readFileSync(join(ROOT, 'examples/specs', `${name}.json`), 'utf8'))));
}

test('安全报告的结论行与退出码行都在', () => {
  const text = renderText(run('safe'));
  assert.match(text, /结论  安全（safe）  退出码 0/);
  assert.match(text, /退出码 0（全部证据成立）/);
});

test('不安全报告带规则编号、原因与反例', () => {
  const text = renderText(run('short-ttl'));
  assert.match(text, /W001/);
  assert.match(text, /TTL 覆盖不了最坏重试跨度/);
  assert.match(text, /反例（已复现）/);
  assert.match(text, /次重复执行/);
});

test('未知不会被渲染成安全', () => {
  const text = renderText(run('capacity-missing'));
  assert.match(text, /结论  未知（unknown）/);
  assert.match(text, /容量  未知/);
  assert.doesNotMatch(text, /结论  安全/);
});

test('容量命令对未知给出原因', () => {
  const text = renderCapacity(run('capacity-missing'));
  assert.match(text, /未知（missing-capacity）/);
});

test('容量命令打印所需容量与驱逐概率', () => {
  const text = renderCapacity(run('capacity-thin'));
  assert.match(text, /需要容量/);
  assert.match(text, /驱逐概率/);
});

test('explain 打印每一次尝试与过期时刻', () => {
  const text = renderAttempts(run('short-ttl'));
  assert.match(text, /重试时间轴/);
  // 判据是「该次开始时记录还在不在」，不是「该次跑完时」——表头必须与之一致。
  assert.match(text, /#\s+开始\s+该次结束\s+状态/);
  assert.match(text, /开始时记录已过期 → 重复/);
  assert.match(text, /记录过期时刻/);
});

test('rules 覆盖每一条规则', () => {
  const text = renderRules(RULES);
  for (const r of RULES) assert.ok(text.includes(r.code), `缺 ${r.code}`);
  assert.match(text, /退出码 0 安全/);
});

test('usage 列出全部子命令与四个退出码', () => {
  const text = renderUsage('0.1.0');
  for (const cmd of ['check', 'witness', 'capacity', 'explain', 'rules', 'init']) assert.ok(text.includes(cmd));
  for (const code of ['0', '1', '2', '3']) assert.ok(text.includes(`  ${code}  `));
});

test('JSON 输出可解析且带 verdict/exitCode', () => {
  const data = JSON.parse(renderJson(run('capacity-small')));
  assert.equal(data.verdict, 'unsafe');
  assert.equal(data.exitCode, 1);
  assert.equal(data.findings[0].code, 'W010');
});
