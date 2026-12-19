// src/core/fit/polynomial.ts — T2.3 常数 / 一次 / 二次 / 三次求解器（DATA.md §4.1 / §4.2 / §4.2.1，API.md §5.2）
// 契约要点：
// - solver 全程不抛错；不可解返回 applicable=false + skipReason（需求 7.2）；不用 try/catch 掩盖内部 bug，
//   每个不可解分支均由显式前置检查触达。
// - 只读 ctx.scale / ctx.epsilon（契约 C-18），禁止 scaleFor、禁止从点集自行推因变量尺度；
//   n、xRange、cx、sx 属统计量，由传入点集自算（不属于「尺度」口径）。
// - 多项式（含常数）恒 redundant=false（契约 C-1），与 ctx.redundancyMin 无关。
// - n === paramCount 的候选 notes 追加「点数等于参数数，结果为插值，外推不可靠」（多项式亦追加，不影响 redundant）。
// - 淘汰口径（H-11）：confidence=null 时 applicable=true + skipReason='residual-over-threshold'；只有不可解才 applicable=false。
// - QR 前对设计矩阵列做单位范数归一化（解出后按列范数还原系数），避免列尺度悬殊使
//   solveLeastSquaresQR 的 singular 阈值（相对 A 最大列范数）与 ε 口径打架；QR 判秩亏 → skipReason='singular'。
// - 含非有限 x/y 分量的点 → skipReason='degenerate'（自定口径：solver 不去重不过滤，非有限过滤与去重
//   由调用方 preprocess 负责；防御性拒解而非静默使用脏数据或抛错）。
// - kind 门槛（契约 C-15）：仅 real2 可解；real3 → 'no-third-dimension'，complex → 'not-complex'，
//   先于点数判定（与 templates.ts / inverse.ts / implicit.ts 同口径）。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { solveLeastSquaresQR } from './linalg';
import { computeMetrics } from './metrics';
import type { CandidateRecord, Coefficient, Domain, FitType, RawPoint, SolveContext, SkipReason } from './types';

/** n === paramCount 时的固定提示（契约 C-1） */
const INTERPOLATION_NOTE = '点数等于参数数，结果为插值，外推不可靠';

/**
 * kind 门槛（契约 C-15）：常数/一次/二次/三次仅对 real2 求解；real3 → no-third-dimension，
 * complex → not-complex。空集返回 null（无 kind 可判），交给点数判定（与 templates.ts 同口径）。
 */
function kindSkipReason(points: readonly RawPoint[]): SkipReason | null {
  const first = points.length > 0 ? points[0] : undefined;
  if (first === undefined) return null;
  if (first.kind === POINT_KIND.REAL3) return 'no-third-dimension';
  if (first.kind === POINT_KIND.COMPLEX) return 'not-complex';
  return null;
}

/** 多项式系数名（DATA.md §8.2）：a0 为常数项 */
const POLY_COEF_NAMES = ['a0', 'a1', 'a2', 'a3'] as const;

/** 全 null 定义域（全局类型） */
function globalDomain(): Domain {
  return { xMin: null, xMax: null, yMin: null, yMax: null };
}

/**
 * 6 位有效数字、去尾零的展示格式化（DATA.md §8.3；仅用于 expression 展示串，
 * 系数存储保持双精度，渲染一律用系数直接求值——契约 C-16）。
 */
function fmt6(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0'; // 含 -0
  const s = v.toPrecision(6);
  const eIdx = s.indexOf('e');
  if (eIdx < 0) {
    return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  }
  // 指数形式（极小/极大值）：只清理尾数部分的尾零
  const mant = s.slice(0, eIdx);
  const cleaned = mant.includes('.') ? mant.replace(/0+$/, '').replace(/\.$/, '') : mant;
  return `${cleaned}${s.slice(eIdx)}`;
}

/** x 基规范式（DATA.md §8.3）：y = a_k*x^k + … + a1*x + a0，每项都写（含零项），负号写成 " - "，x^1 写作 x。
 * 数值噪声清理：|v| ≤ max|a|×1e-12 的系数在展示串中视为 0（仅影响 expression 字符串；
 * coefficients 存储保持双精度原值，渲染一律用系数直接求值——契约 C-16）。 */
function polyExpression(coeffs: readonly number[]): string {
  const k = coeffs.length - 1;
  let maxAbs = 0;
  for (const v of coeffs) maxAbs = Math.max(maxAbs, Math.abs(v));
  const zeroTol = maxAbs * 1e-12;
  let expr = 'y = ';
  for (let i = k; i >= 0; i--) {
    const raw = coeffs[i] ?? 0;
    const v = Math.abs(raw) <= zeroTol ? 0 : raw;
    const abs = Math.abs(v);
    const term = i === 0 ? fmt6(abs) : i === 1 ? `${fmt6(abs)}*x` : `${fmt6(abs)}*x^${i}`;
    if (i === k) {
      expr += v < 0 ? `-${term}` : term;
    } else {
      expr += v < 0 ? ` - ${term}` : ` + ${term}`;
    }
  }
  return expr;
}

/** 二项式系数 C(n, k)（n、k 很小，乘除累乘即可） */
function binom(n: number, k: number): number {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/**
 * DATA.md §4.2.1 系数回代：给定 p(u) = Σ_{j=0..k} c_j·u^j 与 u = a·x + b，
 * 返回 q(x) = p(a·x + b) 的 x 基系数（x^0..x^k）。
 * 算法：对每个 j 累加 c_j·(a·x + b)^j 的二项式展开，(a·x + b)^j 中 x^i 的系数为 C(j,i)·a^i·b^(j−i)。
 */
function composeAffine(coeffs: readonly number[], a: number, b: number): number[] {
  const k = coeffs.length - 1;
  const out = new Array<number>(k + 1).fill(0);
  for (let j = 0; j <= k; j++) {
    const cj = coeffs[j] ?? 0;
    if (cj === 0) continue;
    for (let i = 0; i <= j; i++) {
      out[i] = (out[i] ?? 0) + cj * binom(j, i) * a ** i * b ** (j - i);
    }
  }
  return out;
}

interface CandidateCommon {
  key: string;
  type: FitType;
  order: number | null;
  paramCount: number;
}

/** 不可解记录：applicable=false + skipReason，其余指标置 null（DATA.md §4 通用规则） */
function inapplicable(ctx: SolveContext, common: CandidateCommon, skipReason: SkipReason): CandidateRecordShape {
  return {
    ...common,
    terms: null,
    template: null,
    applicable: false,
    skipReason,
    nrmse: null,
    maxResidual: null,
    r2: null,
    confidence: null,
    redundant: false, // 常数/一次/二次/三次恒豁免（契约 C-1），不可解记录同样记 false
    coefficients: [],
    expression: null,
    domain: null,
    notes: [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}

type CandidateRecordShape = CandidateRecord;

/**
 * 常数求解器（DATA.md §4.1）：c = mean(y)，残差 r_i = y_i − c。
 * 最低点数 1；n=0 → points-insufficient；y 含非有限值 → degenerate。
 */
export function solveConstant(ctx: SolveContext, points: readonly RawPoint[]): CandidateRecordShape {
  const common: CandidateCommon = { key: 'constant', type: FIT_TYPE.CONSTANT, order: null, paramCount: 1 };
  const n = points.length;
  const kindSkip = kindSkipReason(points);
  if (kindSkip !== null) {
    return inapplicable(ctx, common, kindSkip);
  }
  if (n === 0) {
    return inapplicable(ctx, common, 'points-insufficient');
  }
  const ys: number[] = [];
  for (const p of points) ys.push(p.y);
  if (ys.some((v) => !Number.isFinite(v))) {
    return inapplicable(ctx, common, 'degenerate');
  }
  const c = ys.reduce((s, v) => s + v, 0) / n;
  const residuals = ys.map((y) => y - c);
  const m = computeMetrics(residuals, ys, ctx.scale);
  return {
    ...common,
    terms: null,
    template: null,
    applicable: true,
    // H-11 淘汰口径：confidence=null → applicable=true + skipReason='residual-over-threshold'
    skipReason: m.confidence === null ? 'residual-over-threshold' : null,
    nrmse: m.nrmse,
    maxResidual: m.maxResidual,
    r2: m.r2,
    confidence: m.confidence,
    redundant: false, // 常数恒豁免（契约 C-1），与 ctx.redundancyMin 无关
    coefficients: [{ name: 'c', value: c }],
    expression: `y = ${fmt6(c)}`,
    domain: globalDomain(),
    notes: n === 1 ? [INTERPOLATION_NOTE] : [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}

/** 各阶最低点数（需求 7.2）：一次 2、二次 3、三次 4 */
const POLY_MIN_POINTS: Readonly<Record<1 | 2 | 3, number>> = { 1: 2, 2: 3, 3: 4 };
const POLY_TYPE: Readonly<Record<1 | 2 | 3, FitType>> = {
  1: FIT_TYPE.LINEAR,
  2: FIT_TYPE.QUADRATIC,
  3: FIT_TYPE.CUBIC,
};

/**
 * 一次 / 二次 / 三次求解器（DATA.md §4.2 / §4.2.1）：
 * 归一化变量 u = (x − cx)/sx，设计矩阵列 1, u, u², …, u^k（列单位范数归一化后进 Householder QR），
 * 解出 u 基系数后经 composeAffine 二项式展开回代到 x 基；残差 r_i = ŷ(x_i) − y_i 用回代后系数直接算。
 * n 不足 → points-insufficient；xRange === 0 → x-range-zero（契约 C-3）；秩亏 → singular。
 */
export function solvePolynomial(ctx: SolveContext, points: readonly RawPoint[], order: 1 | 2 | 3): CandidateRecordShape {
  const type = POLY_TYPE[order];
  const common: CandidateCommon = { key: `${type}:${order}`, type, order, paramCount: order + 1 };
  const n = points.length;
  const kindSkip = kindSkipReason(points);
  if (kindSkip !== null) {
    return inapplicable(ctx, common, kindSkip);
  }
  if (n < POLY_MIN_POINTS[order]) {
    return inapplicable(ctx, common, 'points-insufficient');
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of points) {
    xs.push(p.x);
    ys.push(p.y);
  }
  if (xs.some((v) => !Number.isFinite(v)) || ys.some((v) => !Number.isFinite(v))) {
    return inapplicable(ctx, common, 'degenerate');
  }
  const xMin = xs.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const xMax = xs.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  if (xMax - xMin === 0) {
    return inapplicable(ctx, common, 'x-range-zero');
  }
  // 统计量自算（cx/sx 是归一化参数，不属于 ctx.scale 的「因变量尺度」口径；xRange > 0 → sx > 0）
  const cx = xs.reduce((s, v) => s + v, 0) / n;
  let sx = 0;
  for (const x of xs) sx = Math.max(sx, Math.abs(x - cx));

  // 设计矩阵列 1, u, u², …, u^k；列单位范数归一化（避免列尺度悬殊与 linalg singular 相对阈值打架）
  const A: number[][] = [];
  for (let i = 0; i < n; i++) {
    const u = ((xs[i] ?? 0) - cx) / sx;
    const row: number[] = [];
    let pow = 1;
    for (let j = 0; j <= order; j++) {
      row.push(pow);
      pow *= u;
    }
    A.push(row);
  }
  const colNorms: number[] = [];
  for (let j = 0; j <= order; j++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += (A[i]?.[j] ?? 0) ** 2;
    colNorms.push(Math.sqrt(s));
  }
  if (colNorms.some((v) => v === 0)) {
    return inapplicable(ctx, common, 'singular');
  }
  const An = A.map((row) => row.map((v, j) => v / (colNorms[j] ?? 1)));
  const sol = solveLeastSquaresQR(An, ys);
  if (!sol.ok) {
    return inapplicable(ctx, common, 'singular');
  }
  // 按列范数还原 u 基系数，再回代到 x 基：u = (x − cx)/sx = a·x + b，a = 1/sx，b = −cx/sx
  const cu = sol.x.map((v, j) => v / (colNorms[j] ?? 1));
  const a = 1 / sx;
  const b = -cx / sx;
  const ax = composeAffine(cu, a, b);

  // 残差 r_i = ŷ(x_i) − y_i（用回代后的 x 基系数直接算；回代正确性由 debug 抽样点对照核验）
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    let yhat = 0;
    let pow = 1;
    const xi = xs[i] ?? 0;
    for (let j = 0; j <= order; j++) {
      yhat += (ax[j] ?? 0) * pow;
      pow *= xi;
    }
    residuals.push(yhat - (ys[i] ?? 0));
  }
  const m = computeMetrics(residuals, ys, ctx.scale);
  const coefficients: Coefficient[] = [];
  for (let j = 0; j <= order; j++) {
    coefficients.push({ name: POLY_COEF_NAMES[j] ?? `a${j}`, value: ax[j] ?? 0 });
  }
  return {
    ...common,
    terms: null,
    template: null,
    applicable: true,
    skipReason: m.confidence === null ? 'residual-over-threshold' : null,
    nrmse: m.nrmse,
    maxResidual: m.maxResidual,
    r2: m.r2,
    confidence: m.confidence,
    redundant: false, // 多项式恒豁免（契约 C-1），与 ctx.redundancyMin 无关
    coefficients,
    expression: polyExpression(ax),
    domain: globalDomain(),
    notes: n === common.paramCount ? [INTERPOLATION_NOTE] : [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}
