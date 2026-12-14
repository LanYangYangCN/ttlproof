#!/usr/bin/env node
// 并发压测 + 输出确定性。
//
// 两件事：
//   1. 4 个测试进程并发跑，必须全部退出 0（单线程跑不出偶发失败，铁律 12 的反面）；
//   2. 同一组 spec 连跑 3 轮，JSON 输出的 SHA-256 必须逐字节一致。

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(ROOT, 'bin/ttlproof.mjs');
const TEST_FILES = readdirSync(join(ROOT, 'test'))
  .filter((f) => f.endsWith('.test.mjs'))
  .map((f) => join('test', f));

function run(args) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, args, { cwd: ROOT, env });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

const rounds = 3;
const width = 4;
let failed = false;

for (let round = 1; round <= rounds; round += 1) {
  const runs = await Promise.all(Array.from({ length: width }, () => run(['--test', ...TEST_FILES])));
  const bad = runs.filter((r) => r.code !== 0);
  console.log(`轮 ${round}  4 并发测试  ${bad.length === 0 ? '全绿' : `${bad.length} 个失败`}`);
  if (bad.length > 0) {
    failed = true;
    for (const r of bad) console.log(r.out.split('\n').filter((l) => /^not ok|# fail/.test(l)).join('\n'));
  }
}

const specs = ['safe', 'short-ttl', 'capacity-small', 'capacity-thin', 'unbounded'];
const hashes = [];
for (let round = 1; round <= rounds; round += 1) {
  const h = createHash('sha256');
  for (const name of specs) {
    const r = await run([BIN, 'check', join(ROOT, 'examples/specs', `${name}.json`), '--json']);
    h.update(r.out);
  }
  hashes.push(h.digest('hex'));
}
const same = hashes.every((h) => h === hashes[0]);
console.log(`确定性  ${specs.length} 个 spec × ${rounds} 轮  ${same ? `一致（${hashes[0].slice(0, 12)}）` : `不一致：${hashes.join(' / ')}`}`);
if (!same) failed = true;

console.log('');
console.log(failed ? '压测失败' : `${rounds} 轮并发测试 + ${rounds} 轮输出比对全部通过`);
console.log(`退出码 ${failed ? 1 : 0}`);
process.exitCode = failed ? 1 : 0;
