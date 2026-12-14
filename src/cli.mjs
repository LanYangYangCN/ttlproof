// CLI。退出码语义见 renderUsage；不用 process.exit()，避免管道场景丢 stdout。

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { normalizeSpec, SpecError } from './spec.mjs';
import { analyze } from './analyze.mjs';
import { RULES } from './rules.mjs';
import { EXIT_CODES } from './verdict.mjs';
import {
  renderText,
  renderJson,
  renderAttempts,
  renderCapacity,
  renderRules,
  renderUsage,
} from './report.mjs';

export const VERSION = '0.1.0';
const COMMANDS = new Set(['check', 'witness', 'capacity', 'explain', 'rules', 'init']);

const SAMPLE = {
  name: 'checkout-dedupe',
  store: { ttlMs: '24h', capacity: 2_000_000, sweepIntervalMs: '1m', writeDelayMs: '20ms', reuse: false },
  clock: { source: 'wall', skewMs: '2s' },
  traffic: { arrivalsPerSecond: 200 },
  retry: { maxAttempts: 5, baseDelayMs: '30s', factor: 2, capDelayMs: '1m', jitter: 'full', attemptTimeoutMs: '10s' },
  ordering: 'reserve-commit',
  releaseOnFailure: true,
  targetSurvival: 0.999999,
};

function fail(msg) {
  process.stderr.write(`${msg}\n`);
  return EXIT_CODES.usage;
}

function readSpec(path) {
  let text;
  try {
    text = path === '-' ? readFileSync(0, 'utf8') : readFileSync(path, 'utf8');
  } catch (err) {
    throw new SpecError(`读不到 ${path}：${err.message}`);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new SpecError(`${path} 不是合法 JSON：${err.message}`);
  }
  return normalizeSpec(raw);
}

function parse(argv) {
  const opts = { json: false, verify: false, requests: 20_000, path: null };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--verify') opts.verify = true;
    else if (a === '--requests') {
      const v = argv[i + 1];
      if (v === undefined) throw new SpecError('--requests 缺少数值');
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) throw new SpecError(`--requests 必须是 ≥1 的整数，收到 ${v}`);
      opts.requests = n;
      i += 1;
    } else if (a.startsWith('-') && a !== '-') {
      throw new SpecError(`未知选项 ${a}`);
    } else positional.push(a);
  }
  opts.path = positional[0] ?? null;
  return opts;
}

export function main(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(`${renderUsage(VERSION)}\n`);
    return EXIT_CODES.safe;
  }
  if (argv.includes('--version')) {
    process.stdout.write(`${VERSION}\n`);
    return EXIT_CODES.safe;
  }

  const command = argv[0];
  if (!COMMANDS.has(command)) return fail(`未知命令 ${command}\n\n${renderUsage(VERSION)}`);

  if (command === 'rules') {
    process.stdout.write(`${renderRules(RULES)}\n`);
    return EXIT_CODES.safe;
  }

  if (command === 'init') {
    const path = argv[1] ?? 'ttlproof.json';
    if (existsSync(path)) return fail(`${path} 已存在，不覆盖`);
    writeFileSync(path, `${JSON.stringify(SAMPLE, null, 2)}\n`);
    process.stdout.write(`已写入 ${path}\n`);
    return EXIT_CODES.safe;
  }

  let opts;
  try {
    opts = parse(argv.slice(1));
  } catch (err) {
    return fail(err.message);
  }
  if (!opts.path) return fail(`${command} 需要一个 spec 文件（或 - 从 stdin 读）`);

  let spec;
  try {
    spec = readSpec(opts.path);
  } catch (err) {
    if (err instanceof SpecError) return fail(err.message);
    throw err;
  }

  let result;
  try {
    result = analyze(spec, { verify: opts.verify, requests: opts.requests });
  } catch (err) {
    return fail(`分析失败：${err.message}`);
  }

  if (command === 'check') {
    process.stdout.write(`${opts.json ? renderJson(result) : renderText(result)}\n`);
    return result.exitCode;
  }
  if (command === 'witness') {
    if (!result.witness) {
      process.stdout.write(`${spec.name}：没有可构造的时间线反例（结构性问题见 check）\n`);
      return EXIT_CODES.safe;
    }
    process.stdout.write(`${result.witness.description}\n`);
    if (result.witness.check?.reproduced) {
      process.stdout.write(`已复现：${result.witness.check.duplicates} 次重复执行\n`);
      return EXIT_CODES.safe;
    }
    process.stdout.write(`未复现：${result.witness.check?.note ?? '无模拟结果'}\n`);
    return EXIT_CODES.unknown;
  }
  if (command === 'capacity') {
    process.stdout.write(`${renderCapacity(result)}\n`);
    if (result.facts.capacity.state === 'sufficient') return EXIT_CODES.safe;
    if (result.facts.capacity.state === 'evicted') return EXIT_CODES['at-risk'];
    return EXIT_CODES.unknown;
  }
  if (command === 'explain') {
    process.stdout.write(`${renderAttempts(result)}\n`);
    return EXIT_CODES.safe;
  }
  return fail(`未知命令 ${command}`);
}
