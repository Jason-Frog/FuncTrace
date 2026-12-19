// src/core/fit/fourier.ts — T2.5 傅里叶求解器（DATA.md §4.6 / §8.2 / §8.3，API.md §5.2）
// 契约要点（与 polynomial.ts 同口径）：
// - solver 全程不抛错；不可解返回 applicable=false + skipReason（需求 7.2）；每个不可解分支均由
//   显式前置检查触达，不用 try/catch 掩盖内部 bug。
// - 只读 ctx.scale / ctx.epsilon（契约 C-18），禁止 scaleFor、禁止从点集自行推因变量尺度；
//   n、xMin/xMax、xRange 属统计量，由传入点集自算（不属于「尺度」口径）。
// - Kmax = min(LIMITS.FOURIER_MAX_TERMS, floor((n − 1 − ctx.redundancyMin) / 2))（契约 C-4）。
// - fixedTerms 非 null（锁定 K）只解该 K、一条候选；点数下限 max(2K+1, 5)（C-4：锁定路径
//   n ≥ 2K+1，但仍受 7.2 最低 5 点约束），不足 → points-insufficient；锁定路径由调用方把
//   ctx.redundancyMin 置 0，solver 不感知 lockType（契约 C-13）。
// - redundant = n < paramCount + ctx.redundancyMin（paramCount = 2K + 1）；K 未知（无单项语义）
//   的守卫记录恒 false（与 polynomial.ts 不可解记录同口径）。
// - H-11 淘汰口径：confidence=null → applicable=true + skipReason='residual-over-threshold'；
//   只有不可解才 applicable=false。
// - n === paramCount 的候选 notes 追加「点数等于参数数，结果为插值，外推不可靠」（契约 C-1）。
// - QR 前对设计矩阵列做单位范数归一化（解出后按列范数还原系数），避免列尺度悬殊与 linalg
//   singular 相对阈值打架；QR 判秩亏 → skipReason='singular'。
// - 本 solver 只产出全部候选（K=1..Kmax 各一条，K 升序），不做「首个 nrmse ≤ ACCEPT_NRMSE 的
//   最小 K」挑选——取值规则归 fitPoints 主流程（T2.10）。
// - 含非有限 x/y 分量的点 → skipReason='degenerate'（自定口径：solver 不去重不过滤，非有限
//   过滤与去重由调用方 preprocess 负责；防御性拒解而非静默使用脏数据或抛错）。
// - kind 门槛（契约 C-15）：仅 real2 可解；real3 → 'no-third-dimension'，complex → 'not-complex'，
//   先于点数与 fixedTerms 判定（与 templates.ts / inverse.ts / implicit.ts 同口径）。
import { FIT_TYPE, LIMITS, POINT_KIND } from '../appMeta';
import { solveLeastSquaresQR } from './linalg';
import { computeMetrics } from './metrics';
import type { CandidateRecord, Coefficient, Domain, RawPoint, SolveContext, SkipReason } from './types';

/** n === paramCount 时的固定提示（契约 C-1） */
const INTERPOLATION_NOTE = '点数等于参数数，结果为插值，外推不可靠';

/** 最低点数（需求 7.2 / DATA.md §4.6；自动搜索与锁定路径共同下限） */
const FOURIER_MIN_POINTS = 5;

/**
 * 6 位有效数字、去尾零的展示格式化（DATA.md §8.3；仅用于 expression 展示串与 notes 数值，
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

/** 局部拟合提示（DATA.md §4.6 notes 原文，a、b 写数值：6 位有效数字去尾零） */
function localNote(a: number, b: number): string {
  return `局部拟合，仅在 x ∈ [${fmt6(a)}, ${fmt6(b)}] 内有效`;
}

interface FourierCommon {
  key: string;
  terms: number | null;
  paramCount: number;
}

/**
 * K 未知（无单项语义）的守卫记录公共字段：n<5 / x-range-zero / degenerate / Kmax<1 等分支。
 * key 用 fourier:0 与可解候选的 fourier:K 区分；paramCount 记 K=1 的最小参数数 3，仅作占位。
 */
const GUARD_COMMON: FourierCommon = { key: 'fourier:0', terms: null, paramCount: 3 };

/**
 * kind 门槛（契约 C-15）：傅里叶仅对 real2 求解；real3 → no-third-dimension，complex → not-complex。
 * 空集返回 null（无 kind 可判），交给点数判定（与 templates.ts 同口径）。
 */
function kindSkipReason(points: readonly RawPoint[]): SkipReason | null {
  const first = points.length > 0 ? points[0] : undefined;
  if (first === undefined) return null;
  if (first.kind === POINT_KIND.REAL3) return 'no-third-dimension';
  if (first.kind === POINT_KIND.COMPLEX) return 'not-complex';
  return null;
}

/** 不可解记录：applicable=false + skipReason，其余指标置 null（DATA.md §4 通用规则） */
function inapplicable(ctx: SolveContext, common: FourierCommon, skipReason: SkipReason, redundant: boolean): CandidateRecord {
  return {
    key: common.key,
    type: FIT_TYPE.FOURIER,
    order: null,
    terms: common.terms,
    template: null,
    paramCount: common.paramCount,
    applicable: false,
    skipReason,
    nrmse: null,
    maxResidual: null,
    r2: null,
    confidence: null,
    redundant,
    coefficients: [],
    expression: null,
    domain: null,
    notes: [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}

/**
 * 傅里叶展示规范式（DATA.md §8.3）：y = a0 + c1*cos(1*w*(x - a)) + s1*sin(1*w*(x - a)) + …
 * 每项都写（含系数为 0 的项）；k 写整数数值、w 保留字面 w、(x - a) 的 a 写数值（6 位有效数字
 * 去尾零）、系数值 6 位有效数字；负号写成 " - "。
 * 数值噪声清理：|v| ≤ max|系数|×1e-12 的系数在展示串中视为 0（仅影响 expression 字符串；
 * coefficients 存储保持双精度原值，渲染一律用系数直接求值——契约 C-16）。
 */
function fourierExpression(K: number, a0: number, c: readonly number[], s: readonly number[], a: number): string {
  let maxAbs = Math.abs(a0);
  for (let k = 0; k < K; k++) {
    maxAbs = Math.max(maxAbs, Math.abs(c[k] ?? 0), Math.abs(s[k] ?? 0));
  }
  const zeroTol = maxAbs * 1e-12;
  const clean = (v: number): number => (Math.abs(v) <= zeroTol ? 0 : v);
  const arg = `(x - ${fmt6(a)})`;
  let expr = `y = ${fmt6(clean(a0))}`;
  for (let k = 1; k <= K; k++) {
    const cv = clean(c[k - 1] ?? 0);
    const sv = clean(s[k - 1] ?? 0);
    const cosTerm = `${fmt6(Math.abs(cv))}*cos(${k}*w*${arg})`;
    const sinTerm = `${fmt6(Math.abs(sv))}*sin(${k}*w*${arg})`;
    expr += cv < 0 ? ` - ${cosTerm}` : ` + ${cosTerm}`;
    expr += sv < 0 ? ` - ${sinTerm}` : ` + ${sinTerm}`;
  }
  return expr;
}

/**
 * 单个 K 的求解（DATA.md §4.6）：区间 a = xMin、b = xMax、ω = 2π/(b−a)；
 * 基 1, cos(k·ω·(x−a)), sin(k·ω·(x−a))（k=1..K），列单位范数归一化后进 Householder QR，
 * 解出后按列范数还原系数；残差 r_i = ŷ(x_i) − y_i 用还原后系数直接算。
 * 点数下限 max(2K+1, 5)（自动路径已在调用前保证 n ≥ 5，此处检查对锁定路径生效）。
 */
function solveFourierK(ctx: SolveContext, points: readonly RawPoint[], K: number): CandidateRecord {
  const common: FourierCommon = { key: `fourier:${K}`, terms: K, paramCount: 2 * K + 1 };
  const n = points.length;
  if (n < FOURIER_MIN_POINTS || n < 2 * K + 1) {
    return inapplicable(ctx, common, 'points-insufficient', n < common.paramCount + ctx.redundancyMin);
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of points) {
    xs.push(p.x);
    ys.push(p.y);
  }
  if (xs.some((v) => !Number.isFinite(v)) || ys.some((v) => !Number.isFinite(v))) {
    return inapplicable(ctx, common, 'degenerate', n < common.paramCount + ctx.redundancyMin);
  }
  const a = xs.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const b = xs.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  const range = b - a;
  if (range === 0) {
    return inapplicable(ctx, common, 'x-range-zero', n < common.paramCount + ctx.redundancyMin);
  }
  const w = (2 * Math.PI) / range;

  // 设计矩阵：列 1, cos(k·ω·(x−a)), sin(k·ω·(x−a))，k=1..K；列单位范数归一化
  const A: number[][] = [];
  for (let i = 0; i < n; i++) {
    const t = w * ((xs[i] ?? 0) - a);
    const row: number[] = [1];
    for (let k = 1; k <= K; k++) {
      row.push(Math.cos(k * t), Math.sin(k * t));
    }
    A.push(row);
  }
  const colNorms: number[] = [];
  for (let j = 0; j < 2 * K + 1; j++) {
    let s2 = 0;
    for (let i = 0; i < n; i++) s2 += (A[i]?.[j] ?? 0) ** 2;
    colNorms.push(Math.sqrt(s2));
  }
  if (colNorms.some((v) => v === 0)) {
    return inapplicable(ctx, common, 'singular', n < common.paramCount + ctx.redundancyMin);
  }
  const An = A.map((row) => row.map((v, j) => v / (colNorms[j] ?? 1)));
  const sol = solveLeastSquaresQR(An, ys);
  if (!sol.ok) {
    return inapplicable(ctx, common, 'singular', n < common.paramCount + ctx.redundancyMin);
  }
  // 按列范数还原系数：coef[0]=a0，coef[2k−1]=c_k，coef[2k]=s_k
  const coef = sol.x.map((v, j) => v / (colNorms[j] ?? 1));
  const a0 = coef[0] ?? 0;
  const c: number[] = [];
  const s: number[] = [];
  for (let k = 1; k <= K; k++) {
    c.push(coef[2 * k - 1] ?? 0);
    s.push(coef[2 * k] ?? 0);
  }

  // 残差 r_i = ŷ(x_i) − y_i（用还原后的系数直接算；回代正确性由 debug 抽样点对照核验）
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = w * ((xs[i] ?? 0) - a);
    let yhat = a0;
    for (let k = 1; k <= K; k++) {
      yhat += (c[k - 1] ?? 0) * Math.cos(k * t) + (s[k - 1] ?? 0) * Math.sin(k * t);
    }
    residuals.push(yhat - (ys[i] ?? 0));
  }
  const m = computeMetrics(residuals, ys, ctx.scale);

  // 系数命名（DATA.md §8.2）：a0, c1..cK, s1..sK
  const coefficients: Coefficient[] = [{ name: 'a0', value: a0 }];
  for (let k = 1; k <= K; k++) {
    coefficients.push({ name: `c${k}`, value: c[k - 1] ?? 0 });
  }
  for (let k = 1; k <= K; k++) {
    coefficients.push({ name: `s${k}`, value: s[k - 1] ?? 0 });
  }
  const domain: Domain = { xMin: a, xMax: b, yMin: null, yMax: null };
  const notes: string[] = [localNote(a, b)];
  if (n === common.paramCount) {
    notes.push(INTERPOLATION_NOTE);
  }
  return {
    key: common.key,
    type: FIT_TYPE.FOURIER,
    order: null,
    terms: K,
    template: null,
    paramCount: common.paramCount,
    applicable: true,
    // H-11 淘汰口径：confidence=null → applicable=true + skipReason='residual-over-threshold'
    skipReason: m.confidence === null ? 'residual-over-threshold' : null,
    nrmse: m.nrmse,
    maxResidual: m.maxResidual,
    r2: m.r2,
    confidence: m.confidence,
    redundant: n < common.paramCount + ctx.redundancyMin,
    coefficients,
    expression: fourierExpression(K, a0, c, s, a),
    domain,
    notes,
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}

/**
 * 傅里叶求解器（DATA.md §4.6，API.md §5.2）。返回全部候选（每 K 一条，K 升序），不做取值挑选。
 *
 * - fixedTerms === null（递增搜索）：n<5 → points-insufficient（K 未知守卫记录）；含非有限分量
 *   → degenerate；xRange === 0 → x-range-zero（契约 C-3）；
 *   Kmax = min(LIMITS.FOURIER_MAX_TERMS, floor((n − 1 − ctx.redundancyMin) / 2))（契约 C-4），
 *   Kmax < 1（冗余下限过大连 K=1 都放不下）→ points-insufficient 守卫记录；
 *   否则对 K=1..Kmax 逐个 QR 最小二乘，各产出一条 CandidateRecord。
 * - fixedTerms 非 null（锁定 K）：只解该 K、一条候选（契约 C-13；冗余豁免由调用方把
 *   ctx.redundancyMin 置 0 实现，solver 不感知 lockType）。
 */
export function solveFourier(ctx: SolveContext, points: readonly RawPoint[], fixedTerms: number | null): readonly CandidateRecord[] {
  // kind 门槛优先于点数与 fixedTerms 判定（契约 C-15）
  const kindSkip = kindSkipReason(points);
  if (kindSkip !== null) {
    return [inapplicable(ctx, GUARD_COMMON, kindSkip, false)];
  }
  if (fixedTerms !== null) {
    // fitPoints 已校验 fourierTerms ∈ 1..8；直调防御：非法 K 记 degenerate 拒解，不抛错
    if (!Number.isInteger(fixedTerms) || fixedTerms < 1 || fixedTerms > LIMITS.FOURIER_MAX_TERMS) {
      return [inapplicable(ctx, GUARD_COMMON, 'degenerate', false)];
    }
    return [solveFourierK(ctx, points, fixedTerms)];
  }
  const n = points.length;
  if (n < FOURIER_MIN_POINTS) {
    return [inapplicable(ctx, GUARD_COMMON, 'points-insufficient', false)];
  }
  let allFinite = true;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      allFinite = false;
      break;
    }
  }
  if (!allFinite) {
    return [inapplicable(ctx, GUARD_COMMON, 'degenerate', false)];
  }
  const xMin = points.reduce((m, p) => Math.min(m, p.x), Number.POSITIVE_INFINITY);
  const xMax = points.reduce((m, p) => Math.max(m, p.x), Number.NEGATIVE_INFINITY);
  if (xMax - xMin === 0) {
    return [inapplicable(ctx, GUARD_COMMON, 'x-range-zero', false)];
  }
  const kmax = Math.min(LIMITS.FOURIER_MAX_TERMS, Math.floor((n - 1 - ctx.redundancyMin) / 2));
  if (kmax < 1) {
    // 冗余自由度不足连 K=1 都放不下（如 redundancyMin 过大）→ 无候选可产出
    return [inapplicable(ctx, GUARD_COMMON, 'points-insufficient', false)];
  }
  const out: CandidateRecord[] = [];
  for (let k = 1; k <= kmax; k++) {
    out.push(solveFourierK(ctx, points, k));
  }
  return out;
}
