# 架构

一句话：**把「记录能不能活到下一次重试」拆成三条互不重叠的事实，各自证明或各自给出被真跑过的反例。**

不重叠是刻意的。三件事任一为「算不出来」时，另两件事的结论照常输出 ——
但整体结论降级为 `unknown`，不会被另外两条绿灯掩盖。

```
spec.json
   │
   ├─ normalizeSpec ──► 严格 spec（未知字段直接拒）
   │
   ▼
三层事实（互不依赖，各自可单独弃权）
   ├─ 窗口（时间）  coverage()         TTL − 时钟偏差 ≥ 最后一次尝试开始
   ├─ 容量（空间）  evictionProbability  P(驱逐) ≤ 1 − 目标存活率
   └─ 顺序（因果）  classifyOrdering()  预留 → 执行 → 提交，失败释放
   │
   ▼
findings ──► verdictOf ──► exitCode
   │
   ├─► witness（时间线反例）──► verifyWitness（真跑模拟，不复现就撤回结论）
   └─► crosscheck（--verify）──► 解析 vs 模拟，对不上就弃权
```

## 分层

依赖只能从高层指向低层，同层之间不许互相 import。这条不是约定，是断言：
`npm run sync` 会解析每个 `from './x.mjs'`，任何反向或同层依赖都会红。

| 层 | 模块 | 依赖 | 职责 |
|---|---|---|---|
| L0 | `text.mjs` | — | CJK 显示宽度、`padEnd` / `truncate` |
| L0 | `units.mjs` | — | 时长解析与格式化（`500ms` / `24h` / `7d`） |
| L0 | `retry.mjs` | — | 退避序列 → 每次尝试的偏移；`horizonMs` = 最后一次的**起点** |
| L0 | `window.mjs` | — | 窗口覆盖判定（`covered` / `short` / `unbounded` / `invisible-window`） |
| L0 | `occupancy.mjs` | — | `lgamma` / `gammaQ` / 精确 Poisson 尾概率 / 反推所需容量 |
| L0 | `ordering.mjs` | — | 四种写序 → `protected` / `unprotected` / `lost` / `stuck` |
| L0 | `rules.mjs` | — | 19 条规则表（编号、级别、判据、后果、见证） |
| L0 | `simulate.mjs` | — | 离散事件模拟（真推进时间、真挤最老记录） |
| L0 | `crosscheck.mjs` | — | Wilson 区间 + 两个比率的相容性判定 |
| L1 | `spec.mjs` | units | 严格校验 + 默认值填充 |
| L1 | `verdict.mjs` | rules | 四个结论 / 五个退出码 / 弃权码集合 |
| L1 | `witness.mjs` | simulate | 构造最小反例并**跑一遍**验证它 |
| L2 | `analyze.mjs` | L0 + L1 | 把 spec 变成事实 + 发现 + 结论 |
| L3 | `report.mjs` | text, units, analyze, verdict | 文本/JSON 渲染（唯一知道排版的地方） |
| L4 | `cli.mjs` | spec, analyze, rules, verdict, report | 参数解析 + 子命令分发 |
| L5 | `index.mjs` | 全部 | 库出口 |

`report.mjs` 依赖 `analyze.mjs` 只为一件事：`formatProbability`（把 `1e-6` 打成 `1.00e-6`）。
这是当前唯一一处「渲染层拉到了组装层」，记在这里，不假装它不存在。

## 时间轴

`t = 0` 是第一次尝试开始。

```
可见           过期
 │              │
 ▼              ▼
 ├──────────────┤                    ← 记录真实可读的区间
 ↑              ↑
 writeDelay     writeDelay + ttl − skew
 │
 ├── 尝试1 ──┤        ├── 尝试2 ──┤        ├── 尝试3 ──┤
 0          t1        d1        d1+t1      d1+d2      …
                      ↑
                      判据看这里：重试「到达」的时刻
```

三条结论：

1. **记录必须在最后一次尝试「开始」时还活着**（`horizon ≤ expiresAt`）。
   为什么不是「结束」：去重表在重试**到达**时查。一次尝试跑到一半记录过期无所谓，
   那一次已经查过了；下一次到达才需要记录还在。
   > 这条曾经写错过一次：早期版本判「结束」，而 `horizonMs` 又额外加了单次超时，
   > 两个错误互相掩盖，`safe` 夹具被判 `unsafe`。修法是回到语义定义，不是调阈值。
2. **第一次重试不能落在 `[0, visibleAt)` 里** —— 记录还没落库，重试看不见它。
3. **清扫周期不减保留时长**。清扫只会在过期之后删，删得晚不会让记录更早消失；
   它只影响容量占用（容量窗口取 `min(TTL, horizon) + sweepInterval / 2`）。

## 容量：为什么不用正态近似

窗口内记录数近似 Poisson(`λ = 到达率 × 窗口`)，驱逐概率是 `P(X > capacity)`。

正态近似在 `λ` 小时还行，但这个工具的默认目标是存活率 `0.999999`，对应 `p = 1e-6` ——
正好是正态近似最不可靠的尾部。尾部误差会把「需要 1369 槽」算成「需要 1100 槽」，
结论从 `unsafe` 翻成 `safe`。

所以用精确尾概率：`P(X > k) = Q(k+1, λ)`，`Q` 是正则化不完全 Gamma 函数，
Lanczos 近似 + 连分式（Numerical Recipes 的 `gammq` 路径）。
`λ > 1e7` 时直接弃权（W015）而不是硬算 —— 连分式在这个区间会失去有效位数。

## 双实现互证

`--verify` 会额外开一条完全独立的路：

| | 解析式 | 模拟 |
|---|---|---|
| 输入 | `λ = rate × window` | 逐条到达时间（Poisson 抽样） |
| 驱逐 | `Q(capacity, λ)` | 真维护有序槽位，真挤最老的一条 |
| 重复 | `1 − covered` 或 `p_evict` | 真检查每次重试到达时记录是否还在 |
| 输出 | 一个概率 | `重复请求数 / cohort` |

两条路**零共享判据代码**（只共用 `retry.mjs` 算偏移，那是输入不是判据）。
用 Wilson 区间判相容：

- 一致 → 通过；
- 不一致 → W030 弃权，**不猜哪边对**；
- 预测为 0 而观测也为 0 → 直接一致（`expected = 0` 会让样本量门槛永远不满足，
  这是个真实的坑，已经单独处理）；
- 观测窗口短于 2× 重试跨度 → 明说「没法验」（`inconclusive/window`），不返回「一致」。

`cohort` 是必要的：只统计「整个重试窗口都落在观测区间内」的请求。
否则末尾那批还没等到重试的请求会被算进分母，系统性拉低重复率 ——
第一次跑 `capacity-small` 时就是这么得到「解析 50% vs 模拟 0%」的假不一致。

## 反例

规则说「不安全」还不够，要给出**时间线**：

```console
$ node bin/ttlproof.mjs witness examples/specs/short-ttl.json
记录在 58020ms 过期，第 4 次尝试在 70000ms 才到
已复现：1 次重复执行
```

`buildWitness` 只造「最小」反例（能复现的最短时间线），`verifyWitness` 把它放进模拟里跑。
跑不出重复 → 撤回原结论，改报 W032 并弃权。
容量类反例要造 `capacity + 1` 个槽位，超过 `MAX_WITNESS_CAPACITY = 50000` 时只给解析式并标 `skipped`，
不假装验过。

## 可执行的不变式

`npm run sync` 的 16 项里，有 5 项是结构不变量而不是规则表对账：

| 不变式 | 为什么需要 |
|---|---|
| 编号唯一且严格升序 | 输出顺序稳定，diff 可读 |
| 编号按分组连续 | 删规则必须留空号说明，不能悄悄补位 |
| `src/` 里没有规则表之外的编号 | 防止幽灵规则（打印得出来但没人发射） |
| 每条规则都有发射点 | 永不触发的规则比没有规则更糟 |
| 依赖只从上层指向下层 | 分层表不能自己证明自己 |

每条规则还必须有**见证**：要么是一个真能让它触发的夹具（15 条），
要么是一个能被测试抓住的变异（4 条，`scripts/mutate.mjs`）。
`sync` 会真跑夹具确认它触发了 —— 不是看代码里有 `'W001'` 这个字符串。

## 目录

```
bin/ttlproof.mjs        入口（EPIPE 处理器：`ttlproof rules | head` 不崩）
src/                    见上面的分层表
examples/specs/         16 个夹具，每个对应一条或几条规则
examples/make-specs.mjs 生成夹具（改阈值后重跑）
examples/demo.mjs       结论矩阵断言，夹具结论被改动就红
test/                   153 个用例
scripts/                sync / mutate / check:readme / stress 四道门
```
