// src/core/fit/complex.ts — T2.9 复变求解器（DATA.md §4.8 / §8.2 / §8.3，API.md §5.2）
// 契约要点（与 polynomial.ts / fourier.ts / multivariate.ts 同口径）：
// - solver 全程不抛错；不可解返回 applicable=false + skipReason（需求 7.2）；每个不可解分支均由
//   显式前置检查触达，不用 try/catch 掩盖内部 bug。
// - 只读 ctx.scale / ctx.epsilon（契约 C-18），禁止 scaleFor、禁止从点集自行推因变量尺度
//   （scaleW 由调用方定死在 ctx.scale 里）；n、z 极差（x/y 分量）属统计量，由传入点集自算。
// - kind 门槛（契约 C-15 / DATA.md §4.8 前置）：仅 kind === 'complex' 走正常求解；其余 kind
//   （real2/real3）返回一条 applicable=false、skipReason='not-complex' 守卫记录（key='complex:0'、
//   paramCount 占位 4，与 multivariate:0 同口径）。kind 门槛优先于点数判定。
// - 最低点数 4（需求 7.2 / DATA.md §4.8）：n < 4 → points-insufficient（阶 1/阶 2 各一条记录）。
// - 含非有限 x/y/wRe/wIm 分量的点 → skipReason='degenerate'（自定口径：solver 不去重不过滤，
//   非有限过滤与去重由调用方 preprocess 负责；防御性拒解而非静默使用脏数据或抛错）。
// - z 全同（xRange === 0 && yRange === 0）→ skipReason='x-range-zero'（契约 C-3，两条记录）。
// - 模型（DATA.md §4.8）：阶 1 w = a + b*z（a、b 复数 → 4 实参数）；阶 2 w = a + b*z + c*z²（6 实参数）。
//   求解把实部、虚部方程联立为实线性系统后做 QR 最小二乘（DATA.md §4.8）。对点 z = x + iy、
//   w = u + iv，参数序 aRe, aIm, bRe, bIm（阶 2 追加 cRe, cIm）：
//   - 阶 1：实部方程 u = aRe + bRe·x − bIm·y；虚部方程 v = aIm + bIm·x + bRe·y
//     → 每点两行：实部行 [1, 0, x, −y] → u；虚部行 [0, 1, y, x] → v
//   - 阶 2：z² = (x²−y²) + i(2xy)，追加两列：
//     实部行 [1, 0, x, −y, x²−y², −2xy] → u；虚部行 [0, 1, y, x, 2xy, x²−y²] → v
//   设计矩阵列做单位范数归一化后再进 Householder QR（列尺度悬殊时防 linalg singular 相对
//   阈值误判），解出后按列范数还原系数；QR 判秩亏 → skipReason='singular'。
//   注：n 个复数方程联立为 2n 行实系统，故「n < 复参数个数」的欠定情形在实系统里仍可能是
//   行数 ≥ 列数的可解系统（如 n=5 解阶 2），是否拒解由 QR 秩判定，不在此预判。
// - 残差口径（自定）：r_i = |ŵ_i − w_i|，即复平面欧氏距离 = hypot(实部差, 虚部差)；
//   computeMetrics 的 yValues 传 |w_i| = hypot(u_i, v_i)（供 SS_tot/R²）；精确判定
//   maxResidual ≤ ε 与归一 nrmse = rmse / ctx.scale 语义不变（rmse 为复平面距离的均方根）。
// - H-11 淘汰口径：confidence=null → applicable=true + skipReason='residual-over-threshold'；
//   只有不可解才 applicable=false。
// - redundant = n < paramCount + ctx.redundancyMin（阶 1 paramCount=4、阶 2 paramCount=6）。
// - n === paramCount 的候选 notes 追加「点数等于参数数，结果为插值，外推不可靠」（契约 C-1）。
// - notes：投影维度：Re(z)–Re(w)（DATA.md §4.8 / §7）。
// - 本 solver 只产出全部候选（阶 1 在前、阶 2 在后），不做取值挑选——取值规则归 fitPoints
//   主流程（T2.10）。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { solveLeastSquaresQR } from './linalg';
import { computeMetrics } from './metrics';
import type { CandidateRecord, Coefficient, Domain, RawPoint, SolveContext, SkipReason } from './types';

/** n === paramCount 时的固定提示（契约 C-1） */
const INTERPOLATION_NOTE = '点数等于参数数，结果为插值，外推不可靠';

/** 最低点数（需求 7.2 / DATA.md §4.8） */
const MIN_POINTS = 4;

/** 系数名（DATA.md §8.2）：阶 1 aRe, aIm, bRe, bIm；阶 2 追加 cRe, cIm */
const CX_COEF_NAMES: Readonly<Record<1 | 2, readonly string[]>> = {
  1: ['aRe', 'aIm', 'bRe', 'bIm'],
  2: ['aRe', 'aIm', 'bRe', 'bIm', 'cRe', 'cIm'],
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

interface CxCommon {
  key: string;
  order: number | null;
  paramCount: number;
}

/**
 * 守卫记录公共字段：kind 非 complex（无复数阶数语义）分支专用。
 * key 用 complex:0 与可解候选的 complex:1/:2 区分；paramCount 记阶 1 的最小参数数 4，仅作占位。
 */
const GUARD_COMMON: CxCommon = { key: 'complex:0', order: null, paramCount: 4 };

/** 不可解记录：applicable=false + skipReason，其余指标置 null（DATA.md §4 通用规则） */
function inapplicable(ctx: SolveContext, common: CxCommon, skipReason: SkipReason, redundant: boolean): CandidateRecord {
  return {
    key: common.key,
    type: FIT_TYPE.COMPLEX,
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

/** 联立实系统的基行（DATA.md §4.8）：每点两行（实部行 → u、虚部行 → v），参数序见文件头 */
function basisRows(order: 1 | 2, x: number, y: number): [number[], number[]] {
  if (order === 1) {
    return [[1, 0, x, -y], [0, 1, y, x]];
  }
  const z2re = x * x - y * y; // z² 实部
  const z2im = 2 * x * y; // z² 虚部
  return [
    [1, 0, x, -y, z2re, -z2im],
    [0, 1, y, x, z2im, z2re],
  ];
}

/**
 * 复变展示规范式（DATA.md §8.3）：`w = (aRe + aImi) + (bRe + bImi)*z`（阶 2 追加 ` + (cRe + cImi)*z^2`）。
 * 每项都写（含系数为 0 的项），复数分量的符号写在括号内，项与项之间恒用 " + " 连接
 * （自定展示口径：复数整体取负不改变其模长语义，符号信息由分量承载，避免双重符号歧义）。
 * 数值噪声清理：|v| ≤ max|系数|×1e-12 的分量在展示串中视为 0（仅影响 expression 字符串；
 * coefficients 存储保持双精度原值，渲染一律用系数直接求值——契约 C-16）。
 */
function cxExpression(order: 1 | 2, coef: readonly number[]): string {
  let maxAbs = 0;
  for (const v of coef) maxAbs = Math.max(maxAbs, Math.abs(v));
  const zeroTol = maxAbs * 1e-12;
  const clean = (v: number): number => (Math.abs(v) <= zeroTol ? 0 : v);
  const cpart = (re: number, im: number): string => {
    const r = clean(re);
    const m = clean(im);
    return `(${fmt6(r)} ${m < 0 ? '-' : '+'} ${fmt6(Math.abs(m))}i)`;
  };
  let expr = `w = ${cpart(coef[0] ?? 0, coef[1] ?? 0)} + ${cpart(coef[2] ?? 0, coef[3] ?? 0)}*z`;
  if (order === 2) {
    expr += ` + ${cpart(coef[4] ?? 0, coef[5] ?? 0)}*z^2`;
  }
  return expr;
}

/**
 * 单阶求解（DATA.md §4.8）：实部/虚部方程联立为 2n 行实系统，设计矩阵列单位范数归一化后进
 * Householder QR 最小二乘，解出后按列范数还原系数；残差 r_i = |ŵ_i − w_i| 用还原后系数直接算。
 * 前置检查（点数 / 非有限 / 极差）由 solveComplex 统一先行，本函数只处理求解期失败（singular）。
 */
function solveOrder(
  ctx: SolveContext,
  xs: readonly number[],
  ys: readonly number[],
  us: readonly number[],
  vs: readonly number[],
  order: 1 | 2,
  domain: Domain,
): CandidateRecord {
  const paramCount = order === 1 ? 4 : 6;
  const common: CxCommon = { key: `complex:${order}`, order, paramCount };
  const n = xs.length;
  const redundant = n < paramCount + ctx.redundancyMin;
  const coefNames = CX_COEF_NAMES[order];

  // 联立实系统：每点两行（实部 → u、虚部 → v）；列单位范数归一化（防列尺度悬殊与 linalg singular 相对阈值打架）
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < n; i++) {
    const [rowRe, rowIm] = basisRows(order, xs[i] ?? 0, ys[i] ?? 0);
    A.push(rowRe);
    b.push(us[i] ?? 0);
    A.push(rowIm);
    b.push(vs[i] ?? 0);
  }
  const colNorms: number[] = [];
  for (let j = 0; j < paramCount; j++) {
    let s2 = 0;
    for (let i = 0; i < A.length; i++) s2 += (A[i]?.[j] ?? 0) ** 2;
    colNorms.push(Math.sqrt(s2));
  }
  if (colNorms.some((v) => v === 0)) {
    return inapplicable(ctx, common, 'singular', redundant);
  }
  const An = A.map((row) => row.map((v, j) => v / (colNorms[j] ?? 1)));
  const sol = solveLeastSquaresQR(An, b);
  if (!sol.ok) {
    return inapplicable(ctx, common, 'singular', redundant);
  }
  // 按列范数还原系数：coef[0]=aRe, coef[1]=aIm, coef[2]=bRe, coef[3]=bIm（阶 2 追加 coef[4]=cRe, coef[5]=cIm）
  const coef = sol.x.map((v, j) => v / (colNorms[j] ?? 1));

  // 残差 r_i = |ŵ_i − w_i| = hypot(实部差, 虚部差)（复平面欧氏距离，口径见文件头；回代正确性由 debug 抽样点对照核验）
  const residuals: number[] = [];
  const wAbs: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = xs[i] ?? 0;
    const y = ys[i] ?? 0;
    const u = us[i] ?? 0;
    const v = vs[i] ?? 0;
    const z2re = x * x - y * y;
    const z2im = 2 * x * y;
    // 阶 1 项恒参与（c 部分只在阶 2 出现，阶 1 时 coef[4]/coef[5] 不存在、按 0 处理）
    const whRe = (coef[0] ?? 0) + (coef[2] ?? 0) * x - (coef[3] ?? 0) * y +
      (order === 2 ? (coef[4] ?? 0) * z2re - (coef[5] ?? 0) * z2im : 0);
    const whIm = (coef[1] ?? 0) + (coef[3] ?? 0) * x + (coef[2] ?? 0) * y +
      (order === 2 ? (coef[4] ?? 0) * z2im + (coef[5] ?? 0) * z2re : 0);
    residuals.push(Math.hypot(whRe - u, whIm - v));
    wAbs.push(Math.hypot(u, v)); // yValues 传 |w_i|（供 SS_tot/R²）
  }
  const m = computeMetrics(residuals, wAbs, ctx.scale);

  const coefficients: Coefficient[] = coef.map((v, j) => ({ name: coefNames[j] ?? `c${j}`, value: v }));
  const notes: string[] = ['投影维度：Re(z)–Re(w)'];
  if (n === paramCount) {
    notes.push(INTERPOLATION_NOTE);
  }
  return {
    key: common.key,
    type: FIT_TYPE.COMPLEX,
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
    expression: cxExpression(order, coef),
    domain,
    notes,
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  };
}

/**
 * 复变求解器（DATA.md §4.8，API.md §5.2）。返回全部候选（阶 1 在前、阶 2 在后），不做取值挑选。
 *
 * 守卫顺序（用户口径）：
 * 1. kind 门槛优先于点数判定：任一点 kind !== 'complex' → 一条 not-complex 守卫记录
 *    （key='complex:0'）；n=0 无 kind 可判，落到点数判定。
 * 2. n < 4 → points-insufficient（阶 1/阶 2 各一条记录，key=complex:1/:2）。
 * 3. 含非有限 x/y/wRe/wIm 分量 → degenerate（两条记录；complex 点缺 wRe/wIm 分量按非有限处理）。
 * 4. z 全同（xRange === 0 && yRange === 0）→ x-range-zero（两条记录，契约 C-3）。
 * 5. 否则阶 1、阶 2 各求解一条候选（singular 逐阶独立判定）。
 */
export function solveComplex(ctx: SolveContext, points: readonly RawPoint[]): readonly CandidateRecord[] {
  // kind 门槛（契约 C-15）：复变仅 complex；real2/real3 直接拒，不看点数
  if (points.some((p) => p.kind !== POINT_KIND.COMPLEX)) {
    return [inapplicable(ctx, GUARD_COMMON, 'not-complex', false)];
  }
  const n = points.length;
  const xs: number[] = [];
  const ys: number[] = [];
  const us: number[] = [];
  const vs: number[] = [];
  for (const p of points) {
    xs.push(p.x);
    ys.push(p.y);
    us.push(p.wRe ?? Number.NaN); // complex 点缺 wRe/wIm 分量按非有限处理
    vs.push(p.wIm ?? Number.NaN);
  }
  if (n < MIN_POINTS) {
    return [
      inapplicable(ctx, { key: 'complex:1', order: 1, paramCount: 4 }, 'points-insufficient', n < 4 + ctx.redundancyMin),
      inapplicable(ctx, { key: 'complex:2', order: 2, paramCount: 6 }, 'points-insufficient', n < 6 + ctx.redundancyMin),
    ];
  }
  if (
    xs.some((v) => !Number.isFinite(v)) ||
    ys.some((v) => !Number.isFinite(v)) ||
    us.some((v) => !Number.isFinite(v)) ||
    vs.some((v) => !Number.isFinite(v))
  ) {
    return [
      inapplicable(ctx, { key: 'complex:1', order: 1, paramCount: 4 }, 'degenerate', n < 4 + ctx.redundancyMin),
      inapplicable(ctx, { key: 'complex:2', order: 2, paramCount: 6 }, 'degenerate', n < 6 + ctx.redundancyMin),
    ];
  }
  const xMin = xs.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const xMax = xs.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  const yMin = ys.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const yMax = ys.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  // z 全同（x、y 分量极差均为 0）→ x-range-zero（契约 C-3，DATA.md §4.8）
  if (xMax - xMin === 0 && yMax - yMin === 0) {
    return [
      inapplicable(ctx, { key: 'complex:1', order: 1, paramCount: 4 }, 'x-range-zero', n < 4 + ctx.redundancyMin),
      inapplicable(ctx, { key: 'complex:2', order: 2, paramCount: 6 }, 'x-range-zero', n < 6 + ctx.redundancyMin),
    ];
  }
  const domain: Domain = { xMin, xMax, yMin, yMax };
  return [
    solveOrder(ctx, xs, ys, us, vs, 1, domain),
    solveOrder(ctx, xs, ys, us, vs, 2, domain),
  ];
}
