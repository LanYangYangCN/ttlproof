// 容量驱逐的概率模型。纯叶子。
//
// 前提（必须成立，否则整个模型不适用）：去重键是「写一次」的 —— 同一个键只会被写一次，
// 之后只读不写。此时 LRU 与 FIFO 对这批记录完全等价（没有复用就没有 LRU 的优势），
// 所以可以用「窗口内到达数 ~ Poisson(λH)」来算一条记录被挤掉的概率。
// store.reuse=true 时这个前提不成立，调用方必须弃权（W013），不能硬算。
//
// 精确 Poisson CDF 用正则化不完全 Gamma 函数 Q(k+1, λ)，不用正态近似：
// 目标存活率常见 1e-6 量级，正态近似在尾部误差足以翻转结论。

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];

export function lgamma(z) {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  const x0 = z - 1;
  let x = LANCZOS[0];
  for (let i = 1; i < 9; i += 1) x += LANCZOS[i] / (x0 + i);
  const t = x0 + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x0 + 0.5) * Math.log(t) - t + Math.log(x);
}

// Q(a,x) = Γ(a,x)/Γ(a)，即 P(X > x) 对 Gamma(a) 分布。
export function gammaQ(a, x) {
  if (!(a > 0)) throw new Error(`gammaQ: a 必须 >0，收到 ${a}`);
  if (x < 0) throw new Error(`gammaQ: x 不能为负，收到 ${x}`);
  if (x === 0) return 1;
  const gln = lgamma(a);
  if (x < a + 1) {
    let ap = a;
    let del = 1 / a;
    let sum = del;
    for (let n = 1; n <= 10_000; n += 1) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-15) break;
    }
    return Math.max(0, Math.min(1, 1 - sum * Math.exp(-x + a * Math.log(x) - gln)));
  }
  let b = x + 1 - a;
  let c = 1 / 1e-300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 10_000; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.max(0, Math.min(1, Math.exp(-x + a * Math.log(x) - gln) * h));
}

export function poissonCdf(k, lambda) {
  if (!(lambda >= 0)) throw new Error(`poissonCdf: λ 必须 ≥0，收到 ${lambda}`);
  if (!Number.isFinite(k)) throw new Error(`poissonCdf: k 必须有限，收到 ${k}`);
  if (k < 0) return 0;
  if (lambda === 0) return 1;
  return gammaQ(Math.floor(k) + 1, lambda);
}

// 最小的 k，使 P(X ≤ k) ≥ p。
export function poissonQuantile(p, lambda) {
  if (!(p > 0 && p < 1)) throw new Error(`poissonQuantile: p 必须在 (0,1)，收到 ${p}`);
  if (lambda === 0) return 0;
  let lo = 0;
  let hi = Math.max(16, Math.ceil(lambda + 12 * Math.sqrt(lambda) + 32));
  while (poissonCdf(hi, lambda) < p) {
    hi *= 2;
    if (hi > 5e7) throw new Error('poissonQuantile: 上界爆炸，λ 超出精确计算范围');
  }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (poissonCdf(mid, lambda) >= p) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// 记录被挤掉的概率：窗口内到达数 ≥ 容量 时，最老的那条被挤出。
export function evictionProbability(capacity, lambda) {
  if (capacity === null) return null;
  if (lambda <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - poissonCdf(capacity - 1, lambda)));
}

export function requiredCapacity(targetSurvival, lambda) {
  if (lambda <= 0) return 1;
  return poissonQuantile(targetSurvival, lambda) + 1;
}

export function expectedOccupancy(ratePerSecond, windowMs) {
  return ratePerSecond * (windowMs / 1000);
}
