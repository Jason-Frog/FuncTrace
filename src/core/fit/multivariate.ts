// src/core/fit/multivariate.ts — T2.8 多元求解器（DATA.md §4.7 / §8.2 / §8.3，API.md §5.2）
// 契约要点（与 polynomial.ts / fourier.ts 同口径）：
// - solver 全程不抛错；不可解返回 applicable=false + skipReason（需求 7.2）；每个不可解分支均由
//   显式前置检查触达，不用 try/catch 掩盖内部 bug。
// - 只读 ctx.scale / ctx.epsilon（契约 C-18），禁止 scaleFor、禁止从点集自行推因变量尺度
//   （scaleZ 由调用方定死在 ctx.scale 里）；n、x/y 极差属统计量，由传入点集自算。
// - kind 门槛（契约 C-15 / DATA.md §4.7 前置）：仅 kind === 'real3' 走正常求解；其余 kind
//   返回一条 applicable=false、skipReason='no-third-dimension' 守卫记录（key='multivariate:0'、
//   paramCount 占位 3，与 fourier.ts 的 fourier:0 同口径）。kind 门槛优先于点数判定。
// - 最低点数 4（需求 7.2 / DATA.md §4.7）：n < 4 → points-insufficient（阶 1/阶 2 各一条记录）。
// - xRange === 0 || yRange === 0 → skipReason='x-range-zero'（契约 C-3）。
// - 模型（DATA.md §4.7）：阶 1 z = a + b*x + c*y；阶 2 z = a + b*x + c*y + d*x² + e*x*y + f*y²。
//   设计矩阵用原始 x/y（不做 u 归一化变换），但列做单位范数归一化后再进 QR（列尺度悬殊时防
//   linalg singular 相对阈值误判），解出后按列范数还原系数；QR 判秩亏 → skipReason='singular'。
// - 每阶一条候选；残差 r_i = ẑ(x_i, y_i) − z_i；computeMetrics(residuals, zValues, ctx.scale)。
// - H-11 淘汰口径：confidence=null → applicable=true + skipReason='residual-over-threshold'；
//   只有不可解才 applicable=false。
// - redundant = n < paramCount + ctx.redundancyMin（阶 1 paramCount=3、阶 2 paramCount=6）。
// - n === paramCount 的候选 notes 追加「点数等于参数数，结果为插值，外推不可靠」。
// - notes：投影维度：y = y0 截面，y0 = 点集 y 的中位数（n 为偶数取中间两数平均）。
// - 本 solver 只产出全部候选（阶 1 在前、阶 2 在后），不做取值挑选——取值规则归 fitPoints
//   主流程（T2.10）。
// - 含非有限 x/y/z 分量的点 → skipReason='degenerate'（自定口径：solver 不去重不过滤，非有限
//   过滤与去重由调用方 preprocess 负责；防御性拒解而非静默使用脏数据或抛错）。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { solveLeastSquaresQR } from './linalg';
import { computeMetrics } from './metrics';
import type { CandidateRecord, Coefficient, Domain, RawPoint, SolveContext, SkipReason } from './types';

/** n === paramCount 时的固定提示（契约 C-1） */
const INTERPOLATION_NOTE = '点数等于参数数，结果为插值，外推不可靠';

/** 最低点数（需求 7.2 / DATA.md §4.7） */
const MIN_POINTS = 4;

/** 系数名（DATA.md §8.2）：阶 1 a, b, c；阶 2 a, b, c, d, e, f */
const MV_COEF_NAMES: Readonly<Record<1 | 2, readonly string[]>> = {
  1: ['a', 'b', 'c'],
  2: ['a', 'b', 'c', 'd', 'e', 'f'],
};

/** 展示规范式各项后缀（DATA.md §8.3）：z = a + b*x + c*y + d*x^2 + e*x*y + f*y^2 */
const TERM_SUFFIX: Readonly<Record<1 | 2, readonly string[]>> = {
  1: ['', '*x', '*y'],
  2: ['', '*x', '*y', '*x^2', '*x*y', '*y^2'],
};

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

/** 点集 y 的中位数（n 为偶数取排序后中间两数平均） */
function median(ys: readonly number[]): number {
  const s = [...ys].sort((a, b) => a - b);
  const n = s.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

interface MvCommon {
  key: string;
  order: number | null;
  paramCount: number;
}

/**
 * 守卫记录公共字段：kind 非 real3（无单项阶数语义）分支专用。
 * key 用 multivariate:0 与可解候选的 multivariate:1/:2 区分；paramCount 记阶 1 的最小参数数 3，仅作占位。
 */
const GUARD_COMMON: MvCommon = { key: 'multivariate:0', order: null, paramCount: 3 };

/** 不可解记录：applicable=false + skipReason，其余指标置 null（DATA.md §4 通用规则） */
function inapplicable(ctx: SolveContext, common: MvCommon, skipReason: SkipReason, redundant: boolean): CandidateRecord {
  return {
    key: common.key,
    type: FIT_TYPE.MULTIVARIATE,
    order: common.order,
    terms: null,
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
 * 多元展示规范式（DATA.md §8.3）：`z = a + b*x + c*y`（阶 2 追加 `+ d*x^2 + e*x*y + f*y^2`），
 * 每项都写（含系数为 0 的项），负号写成 " - "。
 * 数值噪声清理：|v| ≤ max|系数|×1e-12 的系数在展示串中视为 0（仅影响 expression 字符串；
 * coefficients 存储保持双精度原值，渲染一律用系数直接求值——契约 C-16）。
 */
function mvExpression(order: 1 | 2, coef: readonly number[]): string {
  const suffixes = TERM_SUFFIX[order];
  let maxAbs = 0;
  for (const v of coef) maxAbs = Math.max(maxAbs, Math.abs(v));
  const zeroTol = maxAbs * 1e-12;
  let expr = 'z = ';
  for (let j = 0; j < suffixes.length; j++) {
    const raw = Math.abs(coef[j] ?? 0) <= zeroTol ? 0 : (coef[j] ?? 0);
    const term = `${fmt6(Math.abs(raw))}${suffixes[j] ?? ''}`;
    expr += j === 0 ? (raw < 0 ? `-${term}` : term) : raw < 0 ? ` - ${term}` : ` + ${term}`;
  }
  return expr;
}

/** 设计矩阵基行（DATA.md §4.7）：阶 1 列 1, x, y；阶 2 列 1, x, y, x², xy, y²（原始 x/y，不做 u 归一化） */
function basisRow(order: 1 | 2, x: number, y: number): number[] {
  return order === 1 ? [1, x, y] : [1, x, y, x * x, x * y, y * y];
}

/**
 * 单阶求解（DATA.md §4.7）：设计矩阵列单位范数归一化后进 Householder QR 最小二乘，
 * 解出后按列范数还原系数；残差 r_i = ẑ(x_i, y_i) − z_i 用还原后系数直接算。
 * 前置检查（点数 / 非有限 / 极差）由 solveMultivariate 统一先行，本函数只处理求解期失败（singular）。
 */
function solveOrder(
  ctx: SolveContext,
  xs: readonly number[],
  ys: readonly number[],
  zs: readonly number[],
  order: 1 | 2,
  domain: Domain,
): CandidateRecord {
  const paramCount = order === 1 ? 3 : 6;
  const common: MvCommon = { key: `multivariate:${order}`, order, paramCount };
  const n = xs.length;
  const redundant = n < paramCount + ctx.redundancyMin;
  const coefNames = MV_COEF_NAMES[order];
  const colCount = paramCount;

  // 设计矩阵：原始 x/y 基行；列单位范数归一化（防列尺度悬殊与 linalg singular 相对阈值打架）
  const A: number[][] = [];
  for (let i = 0; i < n; i++) {
    A.push(basisRow(order, xs[i] ?? 0, ys[i] ?? 0));
  }
  const colNorms: number[] = [];
  for (let j = 0; j < colCount; j++) {
    let s2 = 0;
    for (let i = 0; i < n; i++) s2 += (A[i]?.[j] ?? 0) ** 2;
    colNorms.push(Math.sqrt(s2));
  }
  if (colNorms.some((v) => v === 0)) {
    return inapplicable(ctx, common, 'singular', redundant);
  }
  const An = A.map((row) => row.map((v, j) => v / (colNorms[j] ?? 1)));
  const sol = solveLeastSquaresQR(An, [...zs]);
  if (!sol.ok) {
    return inapplicable(ctx, common, 'singular', redundant);
  }
  // 按列范数还原系数：coef[0]=a, coef[1]=b, coef[2]=c（阶 2 追加 coef[3]=d, coef[4]=e, coef[5]=f）
  const coef = sol.x.map((v, j) => v / (colNorms[j] ?? 1));

  // 残差 r_i = ẑ(x_i, y_i) − z_i（用还原后的系数直接算；回代正确性由 debug 抽样点对照核验）
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    const bi = basisRow(order, xs[i] ?? 0, ys[i] ?? 0);
    let zhat = 0;
    for (let j = 0; j < colCount; j++) zhat += (coef[j] ?? 0) * (bi[j] ?? 0);
    residuals.push(zhat - (zs[i] ?? 0));
  }
  const m = computeMetrics(residuals, zs, ctx.scale);

  const coefficients: Coefficient[] = coef.map((v, j) => ({ name: coefNames[j] ?? `c${j}`, value: v }));
  const notes: string[] = [`投影维度：y = ${fmt6(median(ys))} 截面`];
  if (n === paramCount) {
    notes.push(INTERPOLATION_NOTE);
  }
  return {
    key: common.key,
    type: FIT_TYPE.MULTIVARIATE,
    order,
    terms: null,
    template: null,
    paramCount,
    applicable: true,
    // H-11 淘汰口径：confidence=null → applicable=true + skipReason='residual-over-threshold'
    skipReason: m.confidence === null ? 'residual-over-threshold' : null,
    nrmse: m.nrmse,
    maxResidual: m.maxResidual,
    r2: m.r2,
    confidence: m.confidence,
    redundant,
    coefficients,
    expression: mvExpression(order, coef),
    domain,
    notes,
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}

/**
 * 多元求解器（DATA.md §4.7，API.md §5.2）。返回全部候选（阶 1 在前、阶 2 在后），不做取值挑选。
 *
 * 守卫顺序（用户口径）：
 * 1. kind 门槛优先于点数判定：任一点 kind !== 'real3' → 一条 no-third-dimension 守卫记录
 *    （key='multivariate:0'）；n=0 无 kind 可判，落到点数判定。
 * 2. n < 4 → points-insufficient（阶 1/阶 2 各一条记录，key=multivariate:1/:2）。
 * 3. 含非有限 x/y/z 分量 → degenerate（两条记录）。
 * 4. xRange === 0 || yRange === 0 → x-range-zero（两条记录，契约 C-3）。
 * 5. 否则阶 1、阶 2 各求解一条候选（singular 逐阶独立判定）。
 */
export function solveMultivariate(ctx: SolveContext, points: readonly RawPoint[]): readonly CandidateRecord[] {
  // kind 门槛（契约 C-15）：多元仅 real3；其余 kind 直接拒，不看点数
  if (points.some((p) => p.kind !== POINT_KIND.REAL3)) {
    return [inapplicable(ctx, GUARD_COMMON, 'no-third-dimension', false)];
  }
  const n = points.length;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  for (const p of points) {
    xs.push(p.x);
    ys.push(p.y);
    zs.push(p.z ?? Number.NaN); // real3 点缺 z 分量按非有限处理
  }
  if (n < MIN_POINTS) {
    return [
      inapplicable(ctx, { key: 'multivariate:1', order: 1, paramCount: 3 }, 'points-insufficient', n < 3 + ctx.redundancyMin),
      inapplicable(ctx, { key: 'multivariate:2', order: 2, paramCount: 6 }, 'points-insufficient', n < 6 + ctx.redundancyMin),
    ];
  }
  if (xs.some((v) => !Number.isFinite(v)) || ys.some((v) => !Number.isFinite(v)) || zs.some((v) => !Number.isFinite(v))) {
    return [
      inapplicable(ctx, { key: 'multivariate:1', order: 1, paramCount: 3 }, 'degenerate', n < 3 + ctx.redundancyMin),
      inapplicable(ctx, { key: 'multivariate:2', order: 2, paramCount: 6 }, 'degenerate', n < 6 + ctx.redundancyMin),
    ];
  }
  const xMin = xs.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const xMax = xs.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  const yMin = ys.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const yMax = ys.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  if (xMax - xMin === 0 || yMax - yMin === 0) {
    return [
      inapplicable(ctx, { key: 'multivariate:1', order: 1, paramCount: 3 }, 'x-range-zero', n < 3 + ctx.redundancyMin),
      inapplicable(ctx, { key: 'multivariate:2', order: 2, paramCount: 6 }, 'x-range-zero', n < 6 + ctx.redundancyMin),
    ];
  }
  const domain: Domain = { xMin, xMax, yMin, yMax };
  return [
    solveOrder(ctx, xs, ys, zs, 1, domain),
    solveOrder(ctx, xs, ys, zs, 2, domain),
  ];
}
