// src/core/fit/implicit.ts — T2.7 隐函数 solver + marching squares 等值线（DATA.md §4.5 / API.md §5.2）
// 规范口径：
// - 导出签名（API.md §5.2 原文）：solveImplicit(ctx, points) → CandidateRecord（单条记录），恒不抛错。
// - 前置检查顺序（TEST.md G-08 / DATA §4 通用规则）：① points[0].kind（real3 → 'no-third-dimension' /
//   complex → 'not-complex'，前置级跳过记录：applicable=false、paramCount=5、order=2、template=null、
//   terms=null、coefficients=[]、expression=null、domain=null、nrmse/maxResidual/r2/confidence=null）
//   → ② n < 4 → 'points-insufficient'（同款单条）。隐函数不做极差判定（DATA §4），交给退化三条。
// - 求解（DATA §4.5 / C-9）：设计矩阵 M（n×6，列 = [1, x, y, x², x·y, y²]，原始坐标，不做缩放变换）；
//   a = smallestSingularVector(M)（归一化 ‖a‖ = 1、固定符号约定）；返回 null 或 ‖a‖ < 1e-12 →
//   skipReason='degenerate'（DATA §4.5 退化①，防御分支：对有限输入 smallestSingularVector 恒返回
//   归一化向量，null 仅由非有限行/空矩阵触发，见文件尾注释）。
// - 退化②③判定容差（自定口径声明）：C-9 只写「a2 = a4 = a5 = 0」，可判定化为 scale 相对的相对容差
//   —— |a_i| ≤ ctx.epsilon（= 1e-6 × ctx.scale）即视为数值零。‖a‖ = 1 归一化下该阈值与 G-08 的
//   ε = 1e-6 口径一致，且随数据尺度缩放，与本项目其他 ε 用法同源。② |a2|、|a4|、|a5| 全 ≤ ε
//   （F 不含 y）→ 'degenerate'；③ |a4|、|a5| ≤ ε 且 |a2| > ε（F 关于 y 线性，可写 y = p(x)，
//   与多项式候选重复）→ 'degenerate'。退化记录同前置级口径。
// - 残差（DATA §4.5）：一阶几何距离 d_i = |F(x_i, y_i)| / max(‖∇F(x_i, y_i)‖, 1e-9·ctx.scale)，
//   ∇F = [a1 + 2a3·x + a4·y, a2 + a4·x + 2a5·y]；computeMetrics(d_i 数组, y_i 数组, ctx.scale)。
// - H-11 淘汰口径：confidence === null → applicable=true、nrmse 保留非 null、confidence=null、
//   skipReason='residual-over-threshold'；否则 applicable=true、skipReason=null。
// - paramCount=5 口径（挂账 H-6）：系数共 6 个 a0..a5，但 paramCount 记 5（TEST.md G-08 与
//   DATA.md §4.5 表头的验收权威值）——6 系数因 ‖a‖ = 1 归一化少 1 个自由度。文档同步在 H-6 挂账中。
// - expression：`<各项> = 0` 展开式，按 a0→a5 顺序、6 位有效数字（DATA §11 展示口径）、跳过近零项
//   （自定口径：|a_i| ≤ 1e-12 视为展示零，‖a‖ = 1 下不可能全项跳过）。系数存储保持双精度原值。
// - domain = 全局 { xMin/xMax/yMin/yMax 全 null }（DATA §4.5），渲染受视口限制。
// - notes：n === paramCount 时追加「点数等于参数数，结果为插值，外推不可靠」；redundant === true
//   时追加「插值解，自由度为 0」。redundant = n < 5 + ctx.redundancyMin（契约 C-1）。
// - traceImplicitContour（渲染用，docs 未定签名，本文件为口径真源）：marching squares，网格步长
//   step、等值线 F = 0、格点边上线性插值（t = fa/(fa−fb)）；网格覆盖整个视口（末点收敛到边界），
//   线段端点恒在视口内，无需额外裁剪。自定口径：① step 非有限或 ≤ 0 → 返回空数组；② 单轴格点数
//   超过 CONTOUR_MAX_GRID 时步长向上夹取（防病态小 step 撑爆内存）；③ f 返回非有限值的格点边
//   不产出穿越点；④ saddle（一格 4 个穿越点）按格子中心值符号确定性配对；⑤ 无随机数、无时钟。
// - 约束：solver 只读 ctx（契约 C-18，禁 scaleFor）；不修改入参；无随机数、无时钟；返回记录与
//   内嵌数组 Object.freeze（CONTRACT 快照冻结）。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { smallestSingularVector } from './linalg';
import { computeMetrics } from './metrics';
import type { CandidateRecord, Coefficient, Domain, RawPoint, SkipReason, SolveContext } from './types';

/** 隐函数阶数（DATA §4.5：阶数上限 2） */
const IMPLICIT_ORDER = 2;
/** paramCount 口径值（H-6 / G-08：6 系数因 ‖a‖=1 归一化少 1 个自由度） */
const IMPLICIT_PARAM_COUNT = 5;
/** 最低点数（需求 7.2 / DATA §4.5） */
const MIN_POINTS = 4;
/** 退化①范数阈值（DATA §4.5：‖a‖ < 1e-12 或全零） */
const NULL_NORM_TOL = 1e-12;
/** expression 近零项阈值（自定口径：‖a‖=1 下 |a_i| ≤ 1e-12 为数值零，仅影响展示串） */
const EXPR_NEAR_ZERO = 1e-12;
/** traceImplicitContour 单轴格点数上限（自定口径，防病态小 step） */
const CONTOUR_MAX_GRID = 2048;

/** 系数名（DATA §4.5：a0…a5，与 F = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y² 下标一致） */
const COEF_NAMES: readonly string[] = ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'];

/** 展示规范式各项后缀（顺序 a0→a5） */
const TERM_SUFFIX: readonly string[] = ['', '*x', '*y', '*x^2', '*x*y', '*y^2'];

/** n === paramCount 时的固定提示（与 multivariate.ts 同文案） */
const INTERPOLATION_NOTE = '点数等于参数数，结果为插值，外推不可靠';
/** redundant === true 时的固定提示（与 multivariate.ts 同文案） */
const REDUNDANT_NOTE = '插值解，自由度为 0';

/** 6 位有效数字并去除尾随零（DATA §11 数值展示口径，与 templates.ts 同款） */
function fmt6(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  return String(Number(v.toPrecision(6)));
}

/** 双层冻结：记录本身 + 内嵌 coefficients / notes / domain 数组对象（CONTRACT 快照冻结） */
function freezeRecord(r: CandidateRecord): CandidateRecord {
  return Object.freeze({
    ...r,
    coefficients: Object.freeze([...r.coefficients]),
    notes: Object.freeze([...r.notes]),
    domain: r.domain === null ? null : Object.freeze({ ...r.domain }),
  });
}

/** 全局 domain（DATA §4.5：null 四字段，渲染受视口限制） */
function globalDomain(): Domain {
  return { xMin: null, xMax: null, yMin: null, yMax: null };
}

/**
 * 跳过记录（前置级 / 退化①②③共用）：applicable=false，指标全 null，coefficients 空。
 * paramCount=5 / order=2（G-08 口径），redundant = n < 5 + ctx.redundancyMin。
 */
function skipRecord(ctx: SolveContext, n: number, skipReason: SkipReason): CandidateRecord {
  return freezeRecord({
    key: 'implicit',
    type: FIT_TYPE.IMPLICIT,
    order: IMPLICIT_ORDER,
    terms: null,
    template: null,
    paramCount: IMPLICIT_PARAM_COUNT,
    applicable: false,
    skipReason,
    nrmse: null,
    maxResidual: null,
    r2: null,
    confidence: null,
    redundant: n < IMPLICIT_PARAM_COUNT + ctx.redundancyMin,
    coefficients: [],
    expression: null,
    domain: null,
    notes: [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  });
}

/** F = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y² 在 (x, y) 处的值（原始坐标） */
function evalF(a: readonly number[], x: number, y: number): number {
  return (
    (a[0] ?? 0) +
    (a[1] ?? 0) * x +
    (a[2] ?? 0) * y +
    (a[3] ?? 0) * x * x +
    (a[4] ?? 0) * x * y +
    (a[5] ?? 0) * y * y
  );
}

/** ‖∇F(x, y)‖，∇F = [a1 + 2a3·x + a4·y, a2 + a4·x + 2a5·y] */
function gradNorm(a: readonly number[], x: number, y: number): number {
  const gx = (a[1] ?? 0) + 2 * (a[3] ?? 0) * x + (a[4] ?? 0) * y;
  const gy = (a[2] ?? 0) + (a[4] ?? 0) * x + 2 * (a[5] ?? 0) * y;
  return Math.hypot(gx, gy);
}

/** F(x, y) = 0 展开式：按 a0→a5 顺序、6 位有效数字、跳过近零项（|a_i| ≤ EXPR_NEAR_ZERO） */
function implicitExpression(a: readonly number[]): string {
  let out = '';
  for (let k = 0; k < 6; k++) {
    const v = a[k] ?? 0;
    if (!Number.isFinite(v) || Math.abs(v) <= EXPR_NEAR_ZERO) continue;
    const term = `${fmt6(Math.abs(v))}${TERM_SUFFIX[k] ?? ''}`;
    out = out === '' ? (v < 0 ? `-${term}` : term) : `${out} ${v < 0 ? '-' : '+'} ${term}`;
  }
  if (out === '') out = '0'; // ‖a‖=1 下不可达，防御
  return `${out} = 0`;
}

/**
 * 隐函数 solver（API.md §5.2 签名；DATA.md §4.5 流程，单条记录）。
 * 前置检查顺序硬要求：kind 门槛先于点数判定（TEST.md B-04 同口径）。
 */
export function solveImplicit(ctx: SolveContext, points: readonly RawPoint[]): CandidateRecord {
  const n = points.length;
  const first = n > 0 ? points[0] : undefined;
  try {
    // ① kind 门槛（契约 C-15：隐函数仅对 real2 求解）
    if (first !== undefined && first.kind === POINT_KIND.REAL3) {
      return skipRecord(ctx, n, 'no-third-dimension');
    }
    if (first !== undefined && first.kind === POINT_KIND.COMPLEX) {
      return skipRecord(ctx, n, 'not-complex');
    }
    // ② 最低点数（需求 7.2）；隐函数不做极差判定（DATA §4），交给退化三条
    if (n < MIN_POINTS) {
      return skipRecord(ctx, n, 'points-insufficient');
    }
    // 设计矩阵 M（n×6，列 = [1, x, y, x², x·y, y²]，原始坐标，只读入参）
    const M: number[][] = [];
    for (const pt of points) {
      M.push([1, pt.x, pt.y, pt.x * pt.x, pt.x * pt.y, pt.y * pt.y]);
    }
    // ③ SVD 最小奇异向量（归一化 ‖a‖=1、固定符号约定，linalg.ts 契约 C-9）
    const svd = smallestSingularVector(M);
    if (svd === null) return skipRecord(ctx, n, 'degenerate'); // 退化①：全零路径（防御，见文件头）
    const a = svd.vector;
    let norm2 = 0;
    for (const v of a) norm2 += v * v;
    if (!(Math.sqrt(norm2) >= NULL_NORM_TOL)) return skipRecord(ctx, n, 'degenerate'); // ‖a‖ < 1e-12
    const a0 = a[0] ?? 0;
    const a1 = a[1] ?? 0;
    const a2 = a[2] ?? 0;
    const a3 = a[3] ?? 0;
    const a4 = a[4] ?? 0;
    const a5 = a[5] ?? 0;
    // ④ 退化②③（C-9，容差 = ctx.epsilon，见文件头自定口径声明）
    const eps = ctx.epsilon;
    if (Math.abs(a2) <= eps && Math.abs(a4) <= eps && Math.abs(a5) <= eps) {
      return skipRecord(ctx, n, 'degenerate'); // F 不含 y
    }
    if (Math.abs(a4) <= eps && Math.abs(a5) <= eps && Math.abs(a2) > eps) {
      return skipRecord(ctx, n, 'degenerate'); // F 关于 y 线性，与多项式候选重复
    }
    // ⑤ 一阶几何距离残差（DATA §4.5），computeMetrics(d_i, y_i, ctx.scale)
    const floor = 1e-9 * ctx.scale;
    const ds: number[] = [];
    const ys: number[] = [];
    for (const pt of points) {
      const f = evalF(a, pt.x, pt.y);
      const g = gradNorm(a, pt.x, pt.y);
      ds.push(Math.abs(f) / Math.max(g, floor));
      ys.push(pt.y);
    }
    const m = computeMetrics(ds, ys, ctx.scale);
    // ⑥ 记录组装（H-11 淘汰口径见文件头）
    const redundant = n < IMPLICIT_PARAM_COUNT + ctx.redundancyMin;
    const notes: string[] = [];
    if (n === IMPLICIT_PARAM_COUNT) notes.push(INTERPOLATION_NOTE);
    if (redundant) notes.push(REDUNDANT_NOTE);
    const coefficients: Coefficient[] = COEF_NAMES.map((name, j) => ({ name, value: a[j] ?? 0 }));
    const over = m.confidence === null;
    return freezeRecord({
      key: 'implicit',
      type: FIT_TYPE.IMPLICIT,
      order: IMPLICIT_ORDER,
      terms: null,
      template: null,
      paramCount: IMPLICIT_PARAM_COUNT,
      applicable: true,
      skipReason: over ? 'residual-over-threshold' : null,
      nrmse: m.nrmse,
      maxResidual: m.maxResidual,
      r2: m.r2,
      confidence: m.confidence,
      redundant,
      coefficients,
      expression: implicitExpression(a),
      domain: globalDomain(),
      notes,
      scale: ctx.scale,
      epsilon: ctx.epsilon,
    });
  } catch {
    // 全函数不抛错（API §5.2 约定）：本 solver 无迭代过程（无 not-converged 语义），
    // 任何意外路径（含 ctx.scale 非法导致 computeMetrics 抛错）归入 degenerate。
    return skipRecord(ctx, n, 'degenerate');
  }
}

/** marching squares 等值线线段（渲染用；docs 未定签名，本文件为口径真源） */
export interface ImplicitContourSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const EMPTY_CONTOUR: readonly ImplicitContourSegment[] = Object.freeze([]);

/** 格点边线性插值：t = fa / (fa − fb)；fa、fb 严格异号（≤0 / >0 两分类）时 t ∈ [0, 1) */
function edgeCrossing(
  px: number,
  py: number,
  qx: number,
  qy: number,
  fa: number,
  fb: number,
): { x: number; y: number } | null {
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
  if ((fa <= 0) === (fb <= 0)) return null;
  const t = fa / (fa - fb);
  return { x: px + t * (qx - px), y: py + t * (qy - py) };
}

/**
 * marching squares 等值线（F = 0，格点边上线性插值，线段端点恒在视口内）。
 * 网格覆盖整个视口（末点收敛到边界）；saddle 按格子中心值符号确定性配对；
 * 无随机数、无时钟；返回数组与线段对象均 Object.freeze。
 */
export function traceImplicitContour(
  f: (x: number, y: number) => number,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  step: number,
): readonly ImplicitContourSegment[] {
  if (
    !Number.isFinite(xMin) || !Number.isFinite(xMax) ||
    !Number.isFinite(yMin) || !Number.isFinite(yMax) ||
    !Number.isFinite(step) || step <= 0 ||
    xMax < xMin || yMax < yMin
  ) {
    return EMPTY_CONTOUR;
  }
  // 步长夹取（自定口径：单轴格点数 ≤ CONTOUR_MAX_GRID，防病态小 step）
  const w = xMax - xMin;
  const h = yMax - yMin;
  const effStep = Math.max(step, w / CONTOUR_MAX_GRID, h / CONTOUR_MAX_GRID);
  const nx = Math.max(1, Math.ceil(w / effStep));
  const ny = Math.max(1, Math.ceil(h / effStep));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= nx; i++) xs.push(Math.min(xMin + i * effStep, xMax));
  for (let j = 0; j <= ny; j++) ys.push(Math.min(yMin + j * effStep, yMax));
  // 格点值缓存（(nx+1)×(ny+1)，列主序：vals[i][j] = f(xs[i], ys[j])）
  const vals: number[][] = [];
  for (let i = 0; i <= nx; i++) {
    const col: number[] = [];
    for (let j = 0; j <= ny; j++) col.push(f(xs[i] ?? 0, ys[j] ?? 0));
    vals.push(col);
  }
  const segments: ImplicitContourSegment[] = [];
  const seg = (p: { x: number; y: number }, q: { x: number; y: number }): void => {
    segments.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y });
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const x0 = xs[i] ?? 0;
      const x1 = xs[i + 1] ?? 0;
      const y0 = ys[j] ?? 0;
      const y1 = ys[j + 1] ?? 0;
      const f00 = vals[i]?.[j] ?? Number.NaN;
      const f10 = vals[i + 1]?.[j] ?? Number.NaN;
      const f01 = vals[i]?.[j + 1] ?? Number.NaN;
      const f11 = vals[i + 1]?.[j + 1] ?? Number.NaN;
      // 四边穿越点，固定顺序 [bottom, right, top, left]
      const cross: { x: number; y: number }[] = [];
      const bottom = edgeCrossing(x0, y0, x1, y0, f00, f10);
      if (bottom !== null) cross.push(bottom);
      const right = edgeCrossing(x1, y0, x1, y1, f10, f11);
      if (right !== null) cross.push(right);
      const top = edgeCrossing(x0, y1, x1, y1, f01, f11);
      if (top !== null) cross.push(top);
      const left = edgeCrossing(x0, y0, x0, y1, f00, f01);
      if (left !== null) cross.push(left);
      if (cross.length === 2) {
        const p0 = cross[0];
        const p1 = cross[1];
        if (p0 !== undefined && p1 !== undefined) seg(p0, p1);
      } else if (cross.length === 4) {
        // saddle：格子中心值符号与 f00 同类 → (bottom,right)+(top,left)；异类 → (bottom,left)+(right,top)
        const p0 = cross[0];
        const p1 = cross[1];
        const p2 = cross[2];
        const p3 = cross[3];
        if (p0 !== undefined && p1 !== undefined && p2 !== undefined && p3 !== undefined) {
          const center = (f00 + f10 + f01 + f11) / 4;
          if (Number.isFinite(center) && (center <= 0) !== (f00 <= 0)) {
            seg(p0, p3);
            seg(p1, p2);
          } else {
            seg(p0, p1);
            seg(p2, p3);
          }
        }
      }
      // cross.length 为 1 / 3（仅可能由非有限格点值引起）→ 跳过该格，不产出线段
    }
  }
  return Object.freeze(segments.map((s) => Object.freeze({ ...s })));
}
