// 规则表。每条规则都必须有发射点与见证 —— scripts/check-rules-sync.mjs 会实跑核对。
//
// severity 决定结论：error → unsafe，unknown → 弃权，warn → at-risk，info → 不影响结论。
// 分组用显式区间，不按「十位数字」分（W010/W011 会被分错桶）。

export const GROUPS = [
  { name: '窗口', from: 1, to: 9 },
  { name: '容量', from: 10, to: 19 },
  { name: '顺序', from: 20, to: 29 },
  { name: '证据', from: 30, to: 39 },
];

export const RULES = [
  {
    code: 'W001',
    severity: 'error',
    title: 'TTL 覆盖不了最坏重试跨度',
    when: '记录有效保留时长 < 写入延迟 + 最坏重试跨度',
    consequence: '最后一次重试到达时记录已过期，同一次意图会被执行第二次',
    witness: { kind: 'fixture', file: 'examples/specs/short-ttl.json' },
  },
  {
    code: 'W002',
    severity: 'warn',
    title: '窗口余量不足两倍',
    when: '保留时长 / 所需跨度 ∈ [1, 2)',
    consequence: '一次流量高峰或一次 GC 抖动就会把余量吃掉',
    witness: { kind: 'fixture', file: 'examples/specs/thin-margin.json' },
  },
  {
    code: 'W003',
    severity: 'error',
    title: '重试次数无上限',
    when: 'retry.maxAttempts 为 null',
    consequence: '最坏跨度是无穷，任何有限 TTL 都覆盖不了；必须给重试设上限',
    witness: { kind: 'fixture', file: 'examples/specs/unbounded.json' },
  },
  {
    code: 'W004',
    severity: 'warn',
    title: '时钟偏差吃掉一半以上窗口',
    when: 'clock.skewMs ≥ store.ttlMs / 2',
    consequence: '读侧时钟稍快就提前判过期，实际保留时长远小于配置值',
    witness: { kind: 'fixture', file: 'examples/specs/skew.json' },
  },
  {
    code: 'W005',
    severity: 'warn',
    title: '写入延迟超过窗口的十分之一',
    when: 'store.writeDelayMs > store.ttlMs / 10',
    consequence: '记录还没可见，重试已经到了；这段空窗期没有去重保护',
    witness: { kind: 'fixture', file: 'examples/specs/write-delay.json' },
  },
  {
    code: 'W006',
    severity: 'error',
    title: '相邻两次尝试会重叠执行',
    when: 'attemptTimeoutMs > 相邻两次尝试的最小间隔',
    consequence: '前一次还没结束下一次已经开始，同一个意图被并发执行两次，去重表挡不住',
    witness: { kind: 'fixture', file: 'examples/specs/overlap.json' },
  },
  {
    code: 'W007',
    severity: 'warn',
    title: '清扫周期过长，过期记录长期占位',
    when: 'store.sweepIntervalMs > store.ttlMs / 10 且声明了容量',
    consequence: '过期记录在下次清扫前仍占槽位，有效容量低于配置值',
    witness: { kind: 'fixture', file: 'examples/specs/slow-sweeper.json' },
  },
  {
    code: 'W010',
    severity: 'error',
    title: '容量装不下窗口内的记录',
    when: '按到达率算出的驱逐概率 > 1 − targetSurvival',
    consequence: '记录在最后一次重试之前被挤掉，重试重新执行副作用',
    witness: { kind: 'fixture', file: 'examples/specs/capacity-small.json' },
  },
  {
    code: 'W011',
    severity: 'unknown',
    title: '没有声明容量',
    when: 'store.capacity 为 null',
    consequence: '无法判断是否会发生提前驱逐；按「未知」处理而不是默认安全',
    witness: { kind: 'fixture', file: 'examples/specs/capacity-missing.json' },
  },
  {
    code: 'W012',
    severity: 'unknown',
    title: '没有声明到达率',
    when: 'traffic.arrivalsPerSecond 为 null',
    consequence: '容量是否够用取决于窗口内写入多少条，缺这个数就无法判定',
    witness: { kind: 'fixture', file: 'examples/specs/rate-missing.json' },
  },
  {
    code: 'W013',
    severity: 'unknown',
    title: '键会被复用，FIFO 模型不适用',
    when: 'store.reuse 为 true',
    consequence: '复用会让 LRU 与 FIFO 分道扬镳，本工具的概率模型不再成立',
    witness: { kind: 'fixture', file: 'examples/specs/reuse.json' },
  },
  {
    code: 'W014',
    severity: 'warn',
    title: '容量余量不足一个数量级',
    when: '驱逐概率在 (target/10, target] 区间',
    consequence: '目标勉强达标，流量翻倍就会越线',
    witness: { kind: 'fixture', file: 'examples/specs/capacity-thin.json' },
  },
  {
    code: 'W015',
    severity: 'unknown',
    title: '窗口内记录数超出精确计算范围',
    when: '到达率 × 容量窗口 > 1e7',
    consequence: '精确 Poisson 求和会退化成数值噪声；本工具不做正态近似，直接弃权',
    witness: { kind: 'mutation', id: 'M11' },
  },
  {
    code: 'W020',
    severity: 'error',
    title: '先产生副作用，后写记录',
    when: 'ordering = effect-then-record',
    consequence: '崩在副作用与记录之间，重试看到「没做过」，同一次意图执行两次',
    witness: { kind: 'fixture', file: 'examples/specs/effect-then-record.json' },
  },
  {
    code: 'W021',
    severity: 'warn',
    title: '预留失败后不释放',
    when: 'ordering = reserve-commit 且 releaseOnFailure = false',
    consequence: '确定性失败也会把键占住，重试被挡到 TTL 过期，表现为「卡住」',
    witness: { kind: 'fixture', file: 'examples/specs/no-release.json' },
  },
  {
    code: 'W022',
    severity: 'error',
    title: '先把记录标成完成，再执行副作用',
    when: 'ordering = commit-before-effect',
    consequence: '崩在中间时账上已完成、副作用没发生，这次意图永久丢失',
    witness: { kind: 'fixture', file: 'examples/specs/commit-before-effect.json' },
  },
  {
    code: 'W030',
    severity: 'unknown',
    title: '解析模型与模拟结果不一致',
    when: '--verify 下模拟观测落在解析预测的置信区间之外',
    consequence: '两份实现互相否定，此时任何结论都不可信，必须弃权',
    witness: { kind: 'mutation', id: 'M08' },
  },
  {
    code: 'W031',
    severity: 'info',
    title: '样本量不足以验证这么小的概率',
    when: '--verify 的请求数 × 预测概率 < 5',
    consequence: '观测到 0 次重复不能证明概率低，只能说明样本不够；解析结论仍然成立',
    witness: { kind: 'mutation', id: 'M09' },
  },
  {
    code: 'W032',
    severity: 'unknown',
    title: '反例没能复现',
    when: 'witness 构造出的时间线跑不出重复执行',
    consequence: '说明解析层的结论与可执行模型矛盾，该结论必须撤回',
    witness: { kind: 'mutation', id: 'M10' },
  },
];

export const RULE_BY_CODE = new Map(RULES.map((r) => [r.code, r]));

export function ruleOf(code) {
  return RULE_BY_CODE.get(code) ?? null;
}

export function rulesInGroup(group) {
  return RULES.filter((r) => {
    const n = Number(r.code.slice(1));
    return n >= group.from && n <= group.to;
  });
}
