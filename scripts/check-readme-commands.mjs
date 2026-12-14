#!/usr/bin/env node
// README 里的每条命令都真跑一遍，输出逐字节比对。
//
// 判据不是退出码 —— 命令可以退出 1（发现重复本来就该退 1），
// 但绝不能出现未捕获异常。所以这里同时查两件事：
//   1. stdout 与 README 里贴的那一段逐字节一致；
//   2. stderr 里没有 `Error:` / `at ` 堆栈行。
//
// 为什么必须逐字节：手抄的示例「写对了」也不能证明它是算出来的（铁律 26）。

import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 两份文档都要验：ARCHITECTURE.md 里也有命令，只验 README 等于给第二份文档开后门。
const DOCS = ['README.md', 'ARCHITECTURE.md'];

const blocks = [];
for (const doc of DOCS) {
  const lines = readFileSync(join(ROOT, doc), 'utf8').split('\n');
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() === '```console') {
      const start = i + 1;
      let j = start;
      while (j < lines.length && lines[j].trim() !== '```') j += 1;
      if (j >= lines.length) {
        console.error(`${doc} 第 ${i + 1} 行的 console 块没有闭合`);
        process.exit(1);
      }
      const body = lines.slice(start, j);
      if (body.length === 0 || !body[0].startsWith('$ ')) {
        console.error(`${doc} 第 ${i + 1} 行的 console 块第一行不是 "$ 命令"`);
        process.exit(1);
      }
      blocks.push({ doc, line: i + 1, cmd: body[0].slice(2), expected: body.slice(1) });
      i = j + 1;
      continue;
    }
    i += 1;
  }
}

if (blocks.length === 0) {
  console.error(`${DOCS.join(' / ')} 里一个 \`\`\`console 块都没有 —— 没有可验证的示例`);
  process.exit(1);
}

function stripTrailingBlank(arr) {
  const out = arr.slice();
  while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
  return out;
}

const results = [];
for (const b of blocks) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const p = spawnSync('/bin/sh', ['-c', b.cmd], { cwd: ROOT, encoding: 'utf8', env });
  const got = stripTrailingBlank(p.stdout.split('\n'));
  const want = stripTrailingBlank(b.expected);
  const same = got.length === want.length && got.every((l, k) => l === want[k]);

  const stack = /(^|\n)\w*Error: /.test(p.stderr) && /(^|\n)\s+at /.test(p.stderr);

  let detail = '';
  if (!same) {
    const firstDiff = want.findIndex((l, k) => got[k] !== l);
    const at = firstDiff === -1 ? Math.min(got.length, want.length) : firstDiff;
    detail = `第 ${at + 1} 行不一致：README「${(want[at] ?? '（无）').slice(0, 60)}」实际「${(got[at] ?? '（无）').slice(0, 60)}」`;
  } else if (stack) {
    detail = '输出对上了但 stderr 里有未捕获异常堆栈';
  }

  results.push({ ...b, same, stack, detail, status: p.status });
}

const width = Math.max(...results.map((r) => r.cmd.length));
for (const r of results) {
  const ok = r.same && !r.stack;
  const tag = r.doc === 'README.md' ? 'README ' : 'ARCH   ';
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${tag}  ${r.cmd.padEnd(width)}  ${ok ? `退出码 ${r.status} / ${r.expected.length} 行` : r.detail}`);
}

const bad = results.filter((r) => !r.same || r.stack);
console.log('');
if (bad.length === 0) {
  const docs = new Set(results.map((r) => r.doc));
  console.log(`${results.length} 条命令逐字节一致（${[...docs].join(' + ')}），stderr 无堆栈`);
  console.log('退出码 0');
  process.exitCode = 0;
} else {
  console.log(`${bad.length} 条不一致`);
  console.log('退出码 1');
  process.exitCode = 1;
}
