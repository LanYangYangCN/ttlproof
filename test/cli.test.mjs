import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin/ttlproof.mjs');
const SPEC = (name) => join(ROOT, 'examples/specs', `${name}.json`);

function cli(args, input) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', cwd: ROOT, env, input });
}

test('无参数打印用法并退 0', () => {
  const p = cli([]);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /用法/);
});

test('--version 打印版本', () => {
  const p = cli(['--version']);
  assert.equal(p.status, 0);
  assert.equal(p.stdout.trim(), '0.1.0');
});

test('未知命令退 2 并在屏幕上说清楚', () => {
  const p = cli(['frobnicate']);
  assert.equal(p.status, 2);
  assert.match(p.stderr, /未知命令 frobnicate/);
});

test('check safe 退 0', () => {
  const p = cli(['check', SPEC('safe')]);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /结论  安全/);
});

test('check short-ttl 退 1', () => {
  const p = cli(['check', SPEC('short-ttl')]);
  assert.equal(p.status, 1);
  assert.match(p.stdout, /W001/);
});

test('check capacity-missing 退 3', () => {
  const p = cli(['check', SPEC('capacity-missing')]);
  assert.equal(p.status, 3);
  assert.match(p.stdout, /未知（unknown）/);
});

test('check --json 输出可解析', () => {
  const p = cli(['check', SPEC('capacity-small'), '--json']);
  assert.equal(p.status, 1);
  const data = JSON.parse(p.stdout);
  assert.equal(data.verdict, 'unsafe');
  assert.equal(data.findings[0].code, 'W010');
});

test('check --verify 不改变 safe 的结论', () => {
  const p = cli(['check', SPEC('safe'), '--verify', '--requests', '5000']);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /观测窗口/);
});

test('--requests 非整数退 2', () => {
  const p = cli(['check', SPEC('safe'), '--requests', 'abc']);
  assert.equal(p.status, 2);
  assert.match(p.stderr, /--requests/);
});

test('未知选项退 2，且屏幕上出现那个选项', () => {
  const p = cli(['check', SPEC('safe'), '--nope']);
  assert.equal(p.status, 2);
  assert.match(p.stderr, /--nope/);
});

test('文件不存在退 2', () => {
  const p = cli(['check', join(ROOT, 'examples/specs/nope.json')]);
  assert.equal(p.status, 2);
  assert.match(p.stderr, /读不到/);
});

test('非法 JSON 退 2', () => {
  const p = cli(['check', '-'], '{not json');
  assert.equal(p.status, 2);
  assert.match(p.stderr, /不是合法 JSON/);
});

test('从 stdin 读 spec', () => {
  const raw = '{"store":{"ttlMs":"1h","capacity":1000000},"traffic":{"arrivalsPerSecond":1},"retry":{"maxAttempts":1}}';
  const p = cli(['check', '-'], raw);
  assert.equal(p.status, 0);
});

test('witness short-ttl 退 0 并说已复现', () => {
  const p = cli(['witness', SPEC('short-ttl')]);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /已复现/);
});

test('witness safe 说没有可构造的反例', () => {
  const p = cli(['witness', SPEC('safe')]);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /没有可构造的时间线反例/);
});

test('capacity 三个结论三个退出码', () => {
  assert.equal(cli(['capacity', SPEC('safe')]).status, 0);
  assert.equal(cli(['capacity', SPEC('capacity-small')]).status, 1);
  assert.equal(cli(['capacity', SPEC('capacity-missing')]).status, 3);
});

test('explain 打印时间轴', () => {
  const p = cli(['explain', SPEC('safe')]);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /重试时间轴/);
});

test('rules 退 0 且列出全部规则', () => {
  const p = cli(['rules']);
  assert.equal(p.status, 0);
  assert.match(p.stdout, /W001/);
  assert.match(p.stdout, /W032/);
});

test('init 写文件，第二次拒绝覆盖', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ttlproof-'));
  try {
    const path = join(dir, 'spec.json');
    const first = cli(['init', path]);
    assert.equal(first.status, 0);
    assert.ok(existsSync(path));
    const second = cli(['init', path]);
    assert.equal(second.status, 2);
    assert.match(second.stderr, /已存在/);
    assert.equal(cli(['check', path]).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
