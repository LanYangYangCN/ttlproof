#!/usr/bin/env node
// 入口。EPIPE 是 `ttlproof rules | head` 的正常现象，不是崩溃。
import { main } from '../src/cli.mjs';

process.stdout.on('error', (err) => {
  if (err && err.code === 'EPIPE') process.exit(0);
});

process.exitCode = main(process.argv.slice(2));
