// src/core/fit/templates.ts — T2.4 初等复合模板族 solver（DATA.md §4.3，17 个模板，每模板一条 CandidateRecord）
// 规范口径：
// - 导出签名（API.md §5.2 原文）：solveElementary(ctx, points) → readonly CandidateRecord[]，恒不抛错。
// - 前置检查顺序（TEST.md B-01/B-04）：① points[0].kind（real3 → 'no-third-dimension' / complex → 'not-complex'，
//   各只产 1 条记录）→ ② n < 3 → 'points-insufficient' → ③ 首尾点 x 相等（points 已排序）→ 'x-range-zero'。
//   前置级跳过只产 1 条记录（template=null, paramCount=0, applicable=false）。
// - 定义域预检：任一数据点违反该模板定义域约束 → 该模板 skipReason='domain-violated'，其余模板照常求解。
//   参数级约束（gauss a·b>0 / tan 无奇点跨越 / asin、acos |b·x|≤1 / rational b·x+c≠0 / recipShift x+b≠0）
//   在收敛后对最终参数复核，违反同样记 'domain-violated'。
//   自定口径（对 DATA §4.3 表中「gauss: a·b > 0」的数据级可判定化）：a·b>0 时模型输出符号恒为 sign(a) 且非零，
//   故 gauss 的数据级预检取「y 同号且非零」；收敛后再复核 a·b>0。
// - 初值（DATA §4.3 初值策略列）：power/exp/log/recip/gauss 线性化闭式；sin/cos/tan 频率网格
//   （b ∈ [1/(10·xRange), 10/xRange] 对数 40 档，每档 a·sin(b·x)+a'·cos(b·x) 线性最小二乘，c = atan2）；
//   其余模板确定性网格搜索（无随机数）。tan 因 tan 无法做 sin/cos 分解，在频率网格上再叠加
//   (−π/2, π/2) 内 24 档确定性相位网格，逐 (b, c) 对幅值 a 做一列线性最小二乘。
//   线性化初值不可行（如 power 遇 y 变号：ln y 无定义，且 a*x^b 在 x>0 上恒定符号、数学上不可能拟合变号数据）
//   或网格全档无效 → 无有效初值 → skipReason='not-converged'（LM 无法启动，需求 23 风险表口径）。
// - 精算：levenbergMarquardt 缺省 opts（= appMeta LM_MAX_ITER/LM_TOL）；λ 自适应（λ0=1e-3，成功×0.1 /
//   失败×10，上限 1e8）已内置于 linalg.ts（其文件头自定口径 3），此处不得重复实现。
// - 不收敛（converged=false 或解/残差非有限）→ 'not-converged'；收敛后 residuals = model(x_i) − y_i 交
//   computeMetrics；confidence===null → applicable=true + skipReason='residual-over-threshold'（挂账 H-11 淘汰口径）。
// - 排序（DATA §4.3「同类型内部排序」）：参数数升序 → nrmse 升序（null 视为 +∞）→ 模板名字典序。
// - 约束：solver 只读 ctx（契约 C-18，不调 scaleFor、不从点集推尺度）；不修改入参；无随机数、无时钟；
//   返回数组与内嵌数组双层 Object.freeze（CONTRACT 快照冻结）。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { levenbergMarquardt, solveLeastSquaresQR } from './linalg';
import { computeMetrics } from './metrics';
import type { CandidateRecord, Coefficient, RawPoint, SkipReason, SolveContext } from './types';

/** 三角类频率网格档数（DATA §4.3：40 档） */
const TRIG_GRID_SIZE = 40;
/** tan 相位网格档数：(−π/2, π/2) 内部等分 24 档（确定性，避开奇点） */
const TAN_PHASE_GRID_SIZE = 24;
/** rational/recipShift 尺度网格档数：±[1e-2, 1e4]·max|x| 对数 13 档 */
const SCALE_GRID_SIZE = 13;
/** f(b·x)+c 族（asin/acos/atan/sinh/cosh/tanh/logistic）初值 b 网格档数 */
const AC_GRID_SIZE = 40;

/** 6 位有效数字并去除尾随零（DATA §11 数值展示口径） */
function fmt6(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  return String(Number(v.toPrecision(6)));
}

/** 对数网格：count 档（count ≥ 2 时含端点），lo/hi 必须为正 */
function logGrid(lo: number, hi: number, count: number): number[] {
  const out: number[] = [];
  if (!(lo > 0) || !(hi > lo) || count < 2 || !Number.isFinite(lo) || !Number.isFinite(hi)) return out;
  const ratio = hi / lo;
  for (let j = 0; j < count; j++) out.push(lo * Math.pow(ratio, j / (count - 1)));
  return out;
}

/** y 全部同号且非零 → 返回符号 ±1；否则 null */
function signOfAll(ys: readonly number[]): 1 | -1 | null {
  if (ys.length === 0) return null;
  const first = ys[0];
  if (first === undefined || first === 0) return null;
  const s: 1 | -1 = first > 0 ? 1 : -1;
  for (const y of ys) {
    if (y === 0 || (y > 0 ? 1 : -1) !== s) return null;
  }
  return s;
}

/** max(|x_min|, |x_max|)；xRange > 0 时恒为正 */
function maxAbsXOf(xs: readonly number[]): number {
  let m = 0;
  for (const x of xs) m = Math.max(m, Math.abs(x));
  return m;
}

/** 残差平方和；含非有限值 → null */
function sseOf(pred: readonly number[], ys: readonly number[]): number | null {
  let sse = 0;
  for (let i = 0; i < pred.length; i++) {
    const v = pred[i];
    if (v === undefined || !Number.isFinite(v)) return null;
    const d = v - (ys[i] ?? 0);
    sse += d * d;
  }
  return Number.isFinite(sse) ? sse : null;
}

/** 网格候选追踪（取残差平方和最小者；并列保持先出现者，确定性） */
class BestInit {
  sse: number = Number.POSITIVE_INFINITY;
  p0: number[] | null = null;
  offer(p0: number[], sse: number | null): void {
    if (sse === null || !Number.isFinite(sse) || !p0.every((v) => Number.isFinite(v))) return;
    if (sse < this.sse) {
      this.sse = sse;
      this.p0 = [...p0];
    }
  }
}

/** sin/cos 频率网格初值（DATA §4.3：a·sin(b·x) + a'·cos(b·x) 线性最小二乘，c = atan2） */
function trigInit(xs: readonly number[], ys: readonly number[], xRange: number, mode: 'sin' | 'cos'): number[] | null {
  const grid = logGrid(1 / (10 * xRange), 10 / xRange, TRIG_GRID_SIZE);
  const best = new BestInit();
  for (const b of grid) {
    const A: number[][] = [];
    for (const x of xs) A.push([Math.sin(b * x), Math.cos(b * x)]);
    const r = solveLeastSquaresQR(A, [...ys]);
    if (!r.ok) continue; // 秩亏 → 该档放弃（DATA §4.3）
    const s = r.x[0] ?? 0; // sin(b·x) 系数
    const co = r.x[1] ?? 0; // cos(b·x) 系数
    const pred = xs.map((x) => s * Math.sin(b * x) + co * Math.cos(b * x));
    const sse = sseOf(pred, ys);
    const amp = Math.hypot(s, co);
    // sin: a·sin(b·x+c) = a·sin(b·x)cos c + a·cos(b·x)sin c → c = atan2(co, s)
    // cos: a·cos(b·x+c) = a·cos(b·x)cos c − a·sin(b·x)sin c → c = atan2(−s, co)
    const c = mode === 'sin' ? Math.atan2(co, s) : Math.atan2(-s, co);
    if (!Number.isFinite(amp) || !Number.isFinite(c)) continue;
    best.offer([amp, b, c], sse);
  }
  return best.p0 === null ? null : [best.p0[0] ?? 0, best.p0[1] ?? 0, best.p0[2] ?? 0];
}

/** tan 初值：频率网格 × (−π/2, π/2) 内 24 档相位网格，逐 (b, c) 对 a 做一列线性最小二乘 */
function tanInit(xs: readonly number[], ys: readonly number[], xRange: number): number[] | null {
  const grid = logGrid(1 / (10 * xRange), 10 / xRange, TRIG_GRID_SIZE);
  const best = new BestInit();
  for (const b of grid) {
    for (let k = 0; k < TAN_PHASE_GRID_SIZE; k++) {
      const c = -Math.PI / 2 + (Math.PI * (k + 0.5)) / TAN_PHASE_GRID_SIZE;
      const A: number[][] = [];
      let ok = true;
      for (const x of xs) {
        const t = Math.tan(b * x + c);
        if (!Number.isFinite(t)) {
          ok = false;
          break;
        }
        A.push([t]);
      }
      if (!ok) continue;
      const r = solveLeastSquaresQR(A, [...ys]);
      if (!r.ok) continue;
      const a = r.x[0] ?? 0;
      const pred = xs.map((x) => a * Math.tan(b * x + c));
      best.offer([a, b, c], sseOf(pred, ys));
    }
  }
  return best.p0 === null ? null : [best.p0[0] ?? 0, best.p0[1] ?? 0, best.p0[2] ?? 0];
}

/** f(b·x)+c 族初值：b ∈ [1/(1000·max|x|), 10/max|x|] 对数 40 档（网格上限保证 |b·x| ≤ 10，避开 sinh/cosh 溢出） */
function gridInitAC(xs: readonly number[], ys: readonly number[], f: (t: number) => number): number[] | null {
  const maxAbsX = maxAbsXOf(xs);
  if (!(maxAbsX > 0)) return null;
  const grid = logGrid(1 / (1000 * maxAbsX), 10 / maxAbsX, AC_GRID_SIZE);
  const best = new BestInit();
  for (const b of grid) {
    const A: number[][] = [];
    let ok = true;
    for (const x of xs) {
      const v = f(b * x);
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      A.push([v, 1]);
    }
    if (!ok) continue;
    const r = solveLeastSquaresQR(A, [...ys]);
    if (!r.ok) continue;
    const a = r.x[0] ?? 0;
    const c = r.x[1] ?? 0;
    const pred = xs.map((x) => a * f(b * x) + c);
    best.offer([a, b, c], sseOf(pred, ys));
  }
  return best.p0 === null ? null : [best.p0[0] ?? 0, best.p0[1] ?? 0, best.p0[2] ?? 0];
}

/** rational 初值：a·x/(b·x+c) ≡ A·x/(x+s)（A=a/b, s=c/b, b≠0），对 s ∈ ±[1e-2,1e4]·max|x| 网格，
 *  逐 s 对 a 做一列线性最小二乘，取 p0 = [a, 1, s] */
function rationalInit(xs: readonly number[], ys: readonly number[]): number[] | null {
  const maxAbsX = maxAbsXOf(xs);
  if (!(maxAbsX > 0)) return null;
  const mags = logGrid(0.01 * maxAbsX, 1e4 * maxAbsX, SCALE_GRID_SIZE);
  const best = new BestInit();
  for (const sgn of [1, -1] as const) {
    for (const mag of mags) {
      const s = sgn * mag;
      const A: number[][] = [];
      let ok = true;
      for (const x of xs) {
        const d = x + s;
        const v = d === 0 ? Number.NaN : x / d;
        if (!Number.isFinite(v)) {
          ok = false;
          break;
        }
        A.push([v]);
      }
      if (!ok) continue;
      const r = solveLeastSquaresQR(A, [...ys]);
      if (!r.ok) continue;
      const a = r.x[0] ?? 0;
      const pred = xs.map((x) => (a * x) / (x + s));
      best.offer([a, 1, s], sseOf(pred, ys));
    }
  }
  return best.p0 === null ? null : [best.p0[0] ?? 0, best.p0[1] ?? 0, best.p0[2] ?? 0];
}

/** recipShift 初值：b ∈ {0} ∪ ±[1e-2, 1e4]·max|x|，逐 b 对 (a, c) 做两列线性最小二乘 */
function recipShiftInit(xs: readonly number[], ys: readonly number[]): number[] | null {
  const maxAbsX = maxAbsXOf(xs);
  if (!(maxAbsX > 0)) return null;
  const mags = logGrid(0.01 * maxAbsX, 1e4 * maxAbsX, SCALE_GRID_SIZE);
  const bs: number[] = [];
  for (const mag of mags) bs.push(mag, -mag);
  if (xs.every((x) => x !== 0)) bs.push(0); // b=0 → a/x + c（x=0 时 1/x 非有限，跳过）
  const best = new BestInit();
  for (const b of bs) {
    const A: number[][] = [];
    let ok = true;
    for (const x of xs) {
      const d = x + b;
      const v = d === 0 ? Number.NaN : 1 / d;
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      A.push([v, 1]);
    }
    if (!ok) continue;
    const r = solveLeastSquaresQR(A, [...ys]);
    if (!r.ok) continue;
    const a = r.x[0] ?? 0;
    const c = r.x[1] ?? 0;
    const pred = xs.map((x) => a / (x + b) + c);
    best.offer([a, b, c], sseOf(pred, ys));
  }
  return best.p0 === null ? null : [best.p0[0] ?? 0, best.p0[1] ?? 0, best.p0[2] ?? 0];
}

/** tan 参数级定义域：[xMin, xMax] 内不得跨越 tan 奇点（b·x + c = π/2 + kπ 无落点） */
function tanParamOk(p: readonly number[], xMin: number, xMax: number): boolean {
  const b = p[1] ?? 0;
  const c = p[2] ?? 0;
  if (!Number.isFinite(b) || !Number.isFinite(c)) return false;
  const lo0 = b * xMin + c;
  const hi0 = b * xMax + c;
  const lo = Math.min(lo0, hi0);
  const hi = Math.max(lo0, hi0);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return false;
  // tan 在长度 ≥ π 的任何区间上取遍全体实数 → 必含奇点
  if (hi - lo >= Math.PI) return false;
  const mid = (lo + hi) / 2;
  const k0 = Math.round((mid - Math.PI / 2) / Math.PI);
  for (let k = k0 - 1; k <= k0 + 1; k++) {
    const pole = Math.PI / 2 + k * Math.PI;
    if (pole >= lo && pole <= hi) return false;
  }
  return true;
}

/** 初值输入（solver 内部从已通过前置检查的点集派生，仅用于初值策略，不涉及尺度） */
interface InitInput {
  xs: readonly number[];
  ys: readonly number[];
  xMin: number;
  xMax: number;
  xRange: number;
}

interface TemplateDef {
  name: string;
  paramNames: readonly string[];
  model: (p: readonly number[], x: number) => number;
  /** 数据级定义域预检：false → 'domain-violated' */
  dataOk: (xs: readonly number[], ys: readonly number[]) => boolean;
  /** 初值策略；null → 无有效初值 → 'not-converged' */
  init: (inp: InitInput) => number[] | null;
  /** 参数级定义域复核（收敛后）；缺省 = 无 */
  paramOk?: (p: readonly number[], xs: readonly number[], xMin: number, xMax: number) => boolean;
  /** 展示表达式（6 位有效数字） */
  expression: (p: readonly number[]) => string;
}

const TEMPLATE_DEFS: readonly TemplateDef[] = [
  {
    name: 'power',
    paramNames: ['a', 'b'],
    model: (p, x) => (p[0] ?? 0) * Math.pow(x, p[1] ?? 0),
    dataOk: (xs) => xs.every((x) => x > 0),
    init: ({ xs, ys }) => {
      // ln y 对 ln x 线性回归：ln y = ln a + b·ln x；y 变号/含零时 ln y 无定义
      // （a*x^b 在 x>0 上恒定符号，数学上不可能拟合变号数据）→ 无有效初值
      const s = signOfAll(ys);
      if (s === null || !xs.every((x) => x > 0)) return null;
      const A = xs.map((x) => [Math.log(x), 1]);
      const r = solveLeastSquaresQR(A, ys.map((y) => Math.log(s * y)));
      if (!r.ok) return null;
      const a = s * Math.exp(r.x[0] ?? 0);
      const b = r.x[1] ?? 0;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return [a, b];
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*x^${fmt6(p[1] ?? 0)}`,
  },
  {
    name: 'exp',
    paramNames: ['a', 'b'],
    model: (p, x) => (p[0] ?? 0) * Math.exp((p[1] ?? 0) * x),
    dataOk: (_xs, ys) => signOfAll(ys) !== null, // y 同号且非零（DATA §4.3）
    init: ({ xs, ys }) => {
      const s = signOfAll(ys);
      if (s === null) return null;
      const A = xs.map((x) => [x, 1]);
      const r = solveLeastSquaresQR(A, ys.map((y) => Math.log(s * y)));
      if (!r.ok) return null;
      const a = s * Math.exp(r.x[0] ?? 0);
      const b = r.x[1] ?? 0;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return [a, b];
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*e^(${fmt6(p[1] ?? 0)}*x)`,
  },
  {
    name: 'log',
    paramNames: ['a', 'b'],
    model: (p, x) => (p[0] ?? 0) * Math.log(x) + (p[1] ?? 0),
    dataOk: (xs) => xs.every((x) => x > 0),
    init: ({ xs, ys }) => {
      const A = xs.map((x) => [Math.log(x), 1]);
      const r = solveLeastSquaresQR(A, [...ys]);
      if (!r.ok) return null;
      const a = r.x[0] ?? 0;
      const b = r.x[1] ?? 0;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return [a, b];
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*ln(x) + ${fmt6(p[1] ?? 0)}`,
  },
  {
    name: 'recip',
    paramNames: ['a', 'b'],
    model: (p, x) => (p[0] ?? 0) / x + (p[1] ?? 0),
    dataOk: (xs) => xs.every((x) => x !== 0),
    init: ({ xs, ys }) => {
      const A = xs.map((x) => [1 / x, 1]);
      const r = solveLeastSquaresQR(A, [...ys]);
      if (!r.ok) return null;
      const a = r.x[0] ?? 0;
      const b = r.x[1] ?? 0;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return [a, b];
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}/x + ${fmt6(p[1] ?? 0)}`,
  },
  {
    name: 'gauss',
    paramNames: ['a', 'b'],
    model: (p, x) => (p[0] ?? 0) * Math.exp(-((p[1] ?? 0) * x * x)),
    dataOk: (_xs, ys) => signOfAll(ys) !== null, // a·b>0 时模型符号恒为 sign(a) 且非零 → y 同号且非零
    init: ({ xs, ys }) => {
      const s = signOfAll(ys);
      if (s === null) return null;
      // ln(s·y) = ln(s·a) − b·x²：斜率 d → b = −d，截距 → a = s·exp(截距)
      const A = xs.map((x) => [x * x, 1]);
      const r = solveLeastSquaresQR(A, ys.map((y) => Math.log(s * y)));
      if (!r.ok) return null;
      const a = s * Math.exp(r.x[1] ?? 0);
      const b = -(r.x[0] ?? 0);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return [a, b];
    },
    paramOk: (p) => {
      const a = p[0] ?? 0;
      const b = p[1] ?? 0;
      return Number.isFinite(a) && Number.isFinite(b) && a * b > 0;
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*e^(${fmt6(-(p[1] ?? 0))}*x^2)`,
  },
  {
    name: 'sin',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.sin((p[1] ?? 0) * x + (p[2] ?? 0)),
    dataOk: () => true,
    init: (inp) => trigInit(inp.xs, inp.ys, inp.xRange, 'sin'),
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*sin(${fmt6(p[1] ?? 0)}*x + ${fmt6(p[2] ?? 0)})`,
  },
  {
    name: 'cos',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.cos((p[1] ?? 0) * x + (p[2] ?? 0)),
    dataOk: () => true,
    init: (inp) => trigInit(inp.xs, inp.ys, inp.xRange, 'cos'),
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*cos(${fmt6(p[1] ?? 0)}*x + ${fmt6(p[2] ?? 0)})`,
  },
  {
    name: 'tan',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.tan((p[1] ?? 0) * x + (p[2] ?? 0)),
    dataOk: () => true,
    init: (inp) => tanInit(inp.xs, inp.ys, inp.xRange),
    paramOk: (p, _xs, xMin, xMax) => tanParamOk(p, xMin, xMax),
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*tan(${fmt6(p[1] ?? 0)}*x + ${fmt6(p[2] ?? 0)})`,
  },
  {
    name: 'asin',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.asin((p[1] ?? 0) * x) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => Math.asin(t)), // |b·x| > 1 → NaN → 该档放弃
    paramOk: (p, xs) => {
      const b = p[1] ?? 0;
      return xs.every((x) => Math.abs(b * x) <= 1);
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*asin(${fmt6(p[1] ?? 0)}*x) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'acos',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.acos((p[1] ?? 0) * x) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => Math.acos(t)),
    paramOk: (p, xs) => {
      const b = p[1] ?? 0;
      return xs.every((x) => Math.abs(b * x) <= 1);
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*acos(${fmt6(p[1] ?? 0)}*x) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'atan',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.atan((p[1] ?? 0) * x) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => Math.atan(t)),
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*atan(${fmt6(p[1] ?? 0)}*x) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'sinh',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.sinh((p[1] ?? 0) * x) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => Math.sinh(t)), // 溢出 → Infinity → 该档放弃
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*sinh(${fmt6(p[1] ?? 0)}*x) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'cosh',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.cosh((p[1] ?? 0) * x) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => Math.cosh(t)),
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*cosh(${fmt6(p[1] ?? 0)}*x) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'tanh',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) * Math.tanh((p[1] ?? 0) * x) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => Math.tanh(t)),
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*tanh(${fmt6(p[1] ?? 0)}*x) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'logistic',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) / (1 + Math.exp(-((p[1] ?? 0) * x))) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => gridInitAC(inp.xs, inp.ys, (t) => 1 / (1 + Math.exp(-t))), // exp 溢出时 1/(1+∞) = 0，有限
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}/(1 + e^(${fmt6(-(p[1] ?? 0))}*x)) + ${fmt6(p[2] ?? 0)}`,
  },
  {
    name: 'rational',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => ((p[0] ?? 0) * x) / ((p[1] ?? 0) * x + (p[2] ?? 0)),
    dataOk: () => true,
    init: (inp) => rationalInit(inp.xs, inp.ys),
    paramOk: (p, xs) => {
      const b = p[1] ?? 0;
      const c = p[2] ?? 0;
      return xs.every((x) => {
        const d = b * x + c;
        return d !== 0 && Number.isFinite(d);
      });
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}*x/(${fmt6(p[1] ?? 0)}*x + ${fmt6(p[2] ?? 0)})`,
  },
  {
    name: 'recipShift',
    paramNames: ['a', 'b', 'c'],
    model: (p, x) => (p[0] ?? 0) / (x + (p[1] ?? 0)) + (p[2] ?? 0),
    dataOk: () => true,
    init: (inp) => recipShiftInit(inp.xs, inp.ys),
    paramOk: (p, xs) => {
      const b = p[1] ?? 0;
      return xs.every((x) => {
        const d = x + b;
        return d !== 0 && Number.isFinite(d);
      });
    },
    expression: (p) => `y = ${fmt6(p[0] ?? 0)}/(x + ${fmt6(p[1] ?? 0)}) + ${fmt6(p[2] ?? 0)}`,
  },
];

/** 双层冻结：记录本身 + 内嵌 coefficients / notes 数组（CONTRACT 快照冻结） */
function freezeRecord(r: CandidateRecord): CandidateRecord {
  return Object.freeze({
    ...r,
    coefficients: Object.freeze([...r.coefficients]),
    notes: Object.freeze([...r.notes]),
  });
}

/** 前置级跳过记录（template=null, paramCount=0，每类只产 1 条） */
function preRecord(ctx: SolveContext, n: number, skipReason: SkipReason): CandidateRecord {
  return freezeRecord({
    key: 'elementary',
    type: FIT_TYPE.ELEMENTARY,
    order: null,
    terms: null,
    template: null,
    paramCount: 0,
    applicable: false,
    skipReason,
    nrmse: null,
    maxResidual: null,
    r2: null,
    confidence: null,
    redundant: n < ctx.redundancyMin,
    coefficients: [],
    expression: null,
    domain: null,
    notes: [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  });
}

/** 模板级跳过记录（domain-violated / not-converged） */
function templateSkipRecord(
  ctx: SolveContext,
  def: TemplateDef,
  n: number,
  skipReason: SkipReason,
): CandidateRecord {
  return freezeRecord({
    key: `elementary:${def.name}`,
    type: FIT_TYPE.ELEMENTARY,
    order: null,
    terms: null,
    template: def.name,
    paramCount: def.paramNames.length,
    applicable: false,
    skipReason,
    nrmse: null,
    maxResidual: null,
    r2: null,
    confidence: null,
    redundant: n < def.paramNames.length + ctx.redundancyMin,
    coefficients: [],
    expression: null,
    domain: null,
    notes: [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  });
}

/** 单模板求解：定义域预检 → 初值 → LM 精算 → 参数级定义域复核 → 指标 → CandidateRecord */
function solveOne(
  def: TemplateDef,
  ctx: SolveContext,
  xs: readonly number[],
  ys: readonly number[],
  xMin: number,
  xMax: number,
): CandidateRecord {
  const n = xs.length;
  const pc = def.paramNames.length;
  const skip = (reason: SkipReason): CandidateRecord => templateSkipRecord(ctx, def, n, reason);
  try {
    if (!def.dataOk(xs, ys)) return skip('domain-violated');
    const p0 = def.init({ xs, ys, xMin, xMax, xRange: xMax - xMin });
    if (p0 === null || !p0.every((v) => Number.isFinite(v))) return skip('not-converged');
    const residual = (p: number[]): number[] => {
      const out = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        out[i] = def.model(p, xs[i] ?? 0) - (ys[i] ?? 0);
      }
      return out;
    };
    // LM λ 自适应已内置于 levenbergMarquardt（缺省 opts = LM_MAX_ITER/LM_TOL），不重复实现
    const lm = levenbergMarquardt(residual, p0);
    const p = lm.params;
    if (!lm.converged || !p.every((v) => Number.isFinite(v))) return skip('not-converged');
    const residuals = residual(p);
    if (!residuals.every((v) => Number.isFinite(v))) return skip('not-converged');
    if (def.paramOk !== undefined && !def.paramOk(p, xs, xMin, xMax)) return skip('domain-violated');
    const m = computeMetrics(residuals, ys, ctx.scale);
    const redundant = n < pc + ctx.redundancyMin;
    const notes: string[] = [];
    if (n === pc) notes.push('点数等于参数数，结果为插值，外推不可靠');
    if (redundant) notes.push('插值解，自由度为 0');
    const coefficients: Coefficient[] = def.paramNames.map((name, j) => ({ name, value: p[j] ?? 0 }));
    const over = m.confidence === null;
    return freezeRecord({
      key: `elementary:${def.name}`,
      type: FIT_TYPE.ELEMENTARY,
      order: null,
      terms: null,
      template: def.name,
      paramCount: pc,
      applicable: true,
      skipReason: over ? 'residual-over-threshold' : null,
      nrmse: m.nrmse,
      maxResidual: m.maxResidual,
      r2: m.r2,
      confidence: m.confidence,
      redundant,
      coefficients,
      expression: def.expression(p),
      domain: null,
      notes,
      scale: ctx.scale,
      epsilon: ctx.epsilon,
    });
  } catch {
    // 全函数不抛错（API §5.2 约定）：任何意外路径归入 not-converged
    return skip('not-converged');
  }
}

/**
 * 初等复合模板族 solver（API.md §5.2 签名；DATA.md §4.3 流程）。
 * 前置通过后恒返回 17 条记录（每模板一条），排序：参数数升序 → nrmse 升序（null 视为 +∞）→ 模板名字典序。
 */
export function solveElementary(ctx: SolveContext, points: readonly RawPoint[]): readonly CandidateRecord[] {
  const out: CandidateRecord[] = [];
  const n = points.length;
  const first = n > 0 ? points[0] : undefined;
  // 前置检查顺序为硬要求（TEST.md B-01：单点必须 points-insufficient；B-04：每类一条 applicable=false 记录）
  if (first !== undefined && first.kind === POINT_KIND.REAL3) {
    out.push(preRecord(ctx, n, 'no-third-dimension'));
  } else if (first !== undefined && first.kind === POINT_KIND.COMPLEX) {
    out.push(preRecord(ctx, n, 'not-complex'));
  } else if (n < 3) {
    out.push(preRecord(ctx, n, 'points-insufficient'));
  } else {
    const xFirst = points[0]?.x ?? 0;
    const xLast = points[n - 1]?.x ?? 0; // points 已排序（Preprocessed.points），首尾点判断 xRange === 0
    if (xFirst === xLast) {
      out.push(preRecord(ctx, n, 'x-range-zero'));
    } else {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const pt of points) {
        xs.push(pt.x);
        ys.push(pt.y);
      }
      const xMin = xFirst;
      const xMax = xLast;
      for (const def of TEMPLATE_DEFS) {
        out.push(solveOne(def, ctx, xs, ys, xMin, xMax));
      }
    }
  }
  // 排序（DATA §4.3 同类型内部排序）：参数数升序 → nrmse 升序（null 视为 +∞）→ 模板名字典序
  const nrmseOf = (c: CandidateRecord): number => c.nrmse ?? Number.POSITIVE_INFINITY;
  const nameOf = (c: CandidateRecord): string => c.template ?? '';
  out.sort((a, b) => {
    if (a.paramCount !== b.paramCount) return a.paramCount - b.paramCount;
    const na = nrmseOf(a);
    const nb = nrmseOf(b);
    if (na !== nb) return na - nb;
    if (nameOf(a) !== nameOf(b)) return nameOf(a) < nameOf(b) ? -1 : 1;
    return 0;
  });
  return Object.freeze(out);
}
