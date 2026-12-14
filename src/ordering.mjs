// 写入顺序的判定。纯叶子。
//
// TTL 再长也救不了「先产生副作用、再记一笔」：
// 崩在两者之间，重试看到的是「没做过」，于是再做一次。
// 反过来「先记账、再做」也不安全：崩在中间，账上写着做过了，副作用却从没发生（丢单）。
//
// 唯一同时挡住两头的形状是「预留 → 执行 → 提交」，且失败必须释放预留。

export function classifyOrdering(ordering, releaseOnFailure) {
  switch (ordering) {
    case 'effect-then-record':
      return { state: 'unprotected', reason: '副作用先发生，记录后写；崩在中间时重试看不到任何记录' };
    case 'commit-before-effect':
      return { state: 'lost', reason: '记录先提交为已完成，副作用后执行；崩在中间时这次意图永远不会被执行' };
    case 'record-only':
      return { state: 'stuck', reason: '只写记录、不区分执行中与已完成；执行失败后重试会被自己的记录挡住' };
    case 'reserve-commit':
      return releaseOnFailure
        ? { state: 'protected', reason: '预留 → 执行 → 提交，失败释放预留' }
        : { state: 'stuck', reason: '预留后失败不释放，重试被挡到 TTL 过期为止' };
    default:
      return { state: 'unprotected', reason: `未知的写入顺序 ${ordering}` };
  }
}
