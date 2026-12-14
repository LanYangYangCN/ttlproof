#!/usr/bin/env node
// 对账脚本的变异测试：把每条关键判据改坏，测试必须变红。
//
// 三条纪律：
//   1. 先跑基线：基线不绿直接退出，否则「每个变异都被抓住」是假的（铁律 55）；
//   2. 只改一处、断言那一处真的只出现一次；
//   3. try/finally 还原 + 结束时逐字节比对快照，改坏源码必须能被发现（铁律 100）。

import { readFileSync, writeFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCK = join(ROOT, '.mutate.lock');
const TEST_FILES = readdirSync(join(ROOT, 'test'))
  .filter((f) => f.endsWith('.test.mjs'))
  .map((f) => join('test', f));

const MUTATIONS = [
  {
    id: 'M01',
    file: 'src/window.mjs',
    find: 'const expiresAt = visibleAt + retentionMs;',
    replace: 'const expiresAt = visibleAt + store.ttlMs;',
    why: '过期时刻忽略时钟偏差',
  },
  {
    id: 'M02',
    file: 'src/retry.mjs',
    find: 'return offsets[offsets.length - 1];',
    replace: 'return offsets[offsets.length - 1] + retry.attemptTimeoutMs;',
    why: '跨度把尝试时长也算进去',
  },
  {
    id: 'M03',
    file: 'src/retry.mjs',
    find: 'if (retry.capDelayMs !== null) d = Math.min(d, retry.capDelayMs);',
    replace: 'if (false) d = Math.min(d, retry.capDelayMs);',
    why: '忽略退避上限',
  },
  {
    id: 'M04',
    file: 'src/occupancy.mjs',
    find: 'return gammaQ(Math.floor(k) + 1, lambda);',
    replace: 'return 1 - gammaQ(Math.floor(k) + 1, lambda);',
    why: 'CDF 取反',
  },
  {
    id: 'M05',
    file: 'src/occupancy.mjs',
    find: 'return Math.max(0, Math.min(1, 1 - poissonCdf(capacity - 1, lambda)));',
    replace: 'return Math.max(0, Math.min(1, 1 - poissonCdf(capacity, lambda)));',
    why: '驱逐边界差一',
  },
  {
    id: 'M06',
    file: 'src/ordering.mjs',
    find: '  return releaseOnFailure',
    replace: '  return true',
    why: '不释放也判成受保护',
  },
  {
    id: 'M07',
    file: 'src/analyze.mjs',
    find: 'const liveWindow = Math.min(spec.store.ttlMs, horizon ?? spec.store.ttlMs);',
    replace: 'const liveWindow = spec.store.ttlMs;',
    why: '容量窗口用 TTL 而不是实际需要的时间',
  },
  {
    id: 'M08',
    file: 'src/crosscheck.mjs',
    find: 'const inside = predicted >= interval[0] - 1e-12 && predicted <= interval[1] + 1e-12;',
    replace: 'const inside = true;',
    why: '互证永远说一致',
  },
  {
    id: 'M09',
    file: 'src/crosscheck.mjs',
    find: 'if (expected < minExpected) {',
    replace: 'if (expected < 0) {',
    why: '样本量门槛失效',
  },
  {
    id: 'M10',
    file: 'src/witness.mjs',
    find: 'reproduced: result.duplicateRequests > 0,',
    replace: 'reproduced: true,',
    why: '反例永远说复现了',
  },
  {
    id: 'M11',
    file: 'src/analyze.mjs',
    find: 'const MAX_LAMBDA = 1e7;',
    replace: 'const MAX_LAMBDA = 1e12;',
    why: '超出精确范围仍硬算',
  },
];

if (existsSync(LOCK)) {
  console.error(`已有变异进程在跑（${LOCK} 存在），先确认没有残留进程再删除它`);
  process.exit(1);
}
writeFileSync(LOCK, String(process.pid));

const snapshot = new Map();
for (const m of MUTATIONS) {
  if (!snapshot.has(m.file)) snapshot.set(m.file, readFileSync(join(ROOT, m.file), 'utf8'));
}

function runTests() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const p = spawnSync(process.execPath, ['--test', ...TEST_FILES], { cwd: ROOT, encoding: 'utf8', env });
  return { status: p.status, out: `${p.stdout}\n${p.stderr}` };
}

function failCount(out) {
  const m = /# fail (\d+)/.exec(out);
  return m ? Number(m[1]) : null;
}

let results = [];
let baselineOk = false;
try {
  const baseline = runTests();
  baselineOk = baseline.status === 0;
  console.log(`基线  ${baselineOk ? '绿' : '红'}（# fail ${failCount(baseline.out) ?? '?'}）`);
  if (!baselineOk) {
    console.error('基线不绿，变异结果不可信；先修测试再跑变异');
    process.exitCode = 1;
  } else {
    for (const m of MUTATIONS) {
      const path = join(ROOT, m.file);
      const original = snapshot.get(m.file);
      const occurrences = original.split(m.find).length - 1;
      if (occurrences !== 1) {
        results.push({ ...m, caught: false, note: `锚点出现 ${occurrences} 次（必须恰好 1 次）` });
        continue;
      }
      try {
        writeFileSync(path, original.replace(m.find, m.replace));
        const r = runTests();
        results.push({ ...m, caught: r.status !== 0, note: `# fail ${failCount(r.out) ?? '?'}` });
      } finally {
        writeFileSync(path, original);
      }
    }
  }
} finally {
  // 还原并逐字节核对
  let dirty = [];
  for (const [file, text] of snapshot) {
    if (readFileSync(join(ROOT, file), 'utf8') !== text) dirty.push(file);
  }
  if (existsSync(LOCK)) unlinkSync(LOCK);
  if (dirty.length > 0) {
    console.error(`源码没有还原：${dirty.join(', ')}`);
    process.exitCode = 1;
  }
}

const width = Math.max(...MUTATIONS.map((m) => m.id.length + m.why.length)) + 4;
for (const r of results) {
  console.log(`${r.caught ? 'ok  ' : 'SURVIVED'}  ${r.id}  ${r.why.padEnd(width)}  ${r.note}`);
}
const survived = results.filter((r) => !r.caught);
console.log('');
if (!baselineOk) {
  console.log('基线红，未执行变异');
  process.exitCode = 1;
} else if (survived.length === 0) {
  console.log(`${results.length} 个变异全部被测试抓住`);
  console.log('退出码 0');
  process.exitCode = 0;
} else {
  console.log(`${survived.length} 个变异存活：${survived.map((s) => s.id).join(',')}`);
  console.log('存活说明断言不够紧 —— 补断言，不要删变异');
  process.exitCode = 1;
}
