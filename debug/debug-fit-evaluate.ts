// debug/debug-fit-evaluate.ts — T2.11 求值唯一入口验收（契约 C-16，TEST.md G-01..G-10 黄金样例抽样对照）
// 无参数，用例与期望值内置；ε 写死在用例里；无随机数、无时钟（确定性逐字节可复现）。
// fixture：debug 侧调 solver 得 CandidateRecord → 断言离散期望 → 转 FitMeta（仅 debug 侧转换，不入 evaluate.ts）。
// 注：附加段 2 的 exp 期望值任务原文写 4.120114742576…，经核算 2.5·e^0.5 = 4.12180317675032，
// 按任务「自行先算准」口径以核算值写死（任务原文数值系笔误）。
import { FIT_CONFIDENCE, FIT_THRESHOLDS, FIT_TYPE, POINT_KIND } from '../src/core/appMeta';
import type { FitType } from '../src/core/appMeta';
import { solveComplex } from '../src/core/fit/complex';
import {
  evaluateComplexProjection,
  evaluateFit,
  evaluateImplicitF,
  evaluateInverseX,
  evaluateMultivariateZ,
  sampleImplicitContour,
} from '../src/core/fit/evaluate';
import { solveFourier } from '../src/core/fit/fourier';
import { solveImplicit } from '../src/core/fit/implicit';
import { solveInverse } from '../src/core/fit/inverse';
import { solveMultivariate } from '../src/core/fit/multivariate';
import { solveConstant, solvePolynomial } from '../src/core/fit/polynomial';
import { preprocess, scaleFor } from '../src/core/fit/preprocess';
import { solveElementary } from '../src/core/fit/templates';
import type { CandidateRecord, FitMeta, Preprocessed, RawPoint, SolveContext } from '../src/core/fit/types';
import { parseExpression } from '../src/core/expr/parse';
import type { CurveSegment } from '../src/core/geometry/sampling';
import type { ViewRange } from '../src/core/geometry/viewport';

console.log('=== debug-fit-evaluate ===');

let failCount = 0;
const failureList: string[] = [];

function report(name: string, ok: boolean, detail: string): void {
  if (!ok) {
    failCount += 1;
    failureList.push(`${name} — ${detail}`);
  }
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name} ${detail}`);
}

/** 离散断言：=== */
function eqCheck(name: string, input: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected;
  report(name, ok, `输入 ${input} 实得 ${String(actual)}（期望 ${String(expected)}，===）`);
}

/** 数值断言（绝对容差，ε 写死在调用处，C-11） */
function numCheck(name: string, input: string, actual: number, expected: number, eps: number): void {
  const diff = Math.abs(actual - expected);
  const ok = diff <= eps;
  report(name, ok, `输入 ${input} 实得 ${actual}（期望 ${expected}，|差| = ${diff.toExponential(3)}，ε = ${eps}）`);
}

/** undefined → '(缺)'，null → 'null'（?? 会把合法的 null 误判为缺失，须显式区分） */
function fmtU(v: unknown): string {
  return v === undefined ? '(缺)' : String(v);
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

function real3(id: string, x: number, y: number, z: number): RawPoint {
  return { id, kind: POINT_KIND.REAL3, x, y, z };
}

/** w = z 的 complex 点（G-10 同款几何坐标） */
function cxIdentity(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.COMPLEX, x, y, wRe: x, wIm: y };
}

/** debug 侧构造 SolveContext（契约 C-18：scale = scaleFor(type, p)） */
function buildCtx(type: FitType, p: Preprocessed): SolveContext {
  const scale = scaleFor(type, p);
  return {
    scale,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE * scale,
    acceptNrmse: FIT_THRESHOLDS.ACCEPT_NRMSE,
    failNrmse: FIT_THRESHOLDS.FAIL_NRMSE,
    redundancyMin: FIT_THRESHOLDS.REDUNDANCY_MIN,
  };
}

/** scale 直接写死的 ctx（G-06 = 1.5 / G-09 = 9 / G-10 = 2，任务口径） */
function mkCtx(scale: number): SolveContext {
  return {
    scale,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE * scale,
    acceptNrmse: FIT_THRESHOLDS.ACCEPT_NRMSE,
    failNrmse: FIT_THRESHOLDS.FAIL_NRMSE,
    redundancyMin: FIT_THRESHOLDS.REDUNDANCY_MIN,
  };
}

/** CandidateRecord → FitMeta（debug 侧转换：null 指标 → NaN、domain 缺 → 全 null、confidence 缺 → exact） */
function toFitMeta(rec: CandidateRecord, pointCount: number): FitMeta {
  return {
    type: rec.type,
    order: rec.order,
    terms: rec.terms,
    template: rec.template,
    coefficients: rec.coefficients,
    r2: rec.r2 ?? Number.NaN,
    nrmse: rec.nrmse ?? Number.NaN,
    maxResidual: rec.maxResidual ?? Number.NaN,
    domain: rec.domain ?? { xMin: null, xMax: null, yMin: null, yMax: null },
    expression: rec.expression ?? '',
    notes: rec.notes,
    confidence: rec.confidence ?? 'exact',
    pointCount,
    scale: rec.scale,
    epsilon: rec.epsilon,
  };
}

/** 手工合成 FitMeta（附加段用；缺省字段填中性值） */
function manualMeta(over: Partial<FitMeta> & Pick<FitMeta, 'type' | 'coefficients'>): FitMeta {
  return {
    order: null,
    terms: null,
    template: null,
    r2: 1,
    nrmse: 0,
    maxResidual: 0,
    domain: { xMin: null, xMax: null, yMin: null, yMax: null },
    expression: '',
    notes: [],
    confidence: 'exact',
    pointCount: 0,
    scale: 1,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE,
    ...over,
  };
}

/** 按系数名取值（与 evaluate.ts 同口径） */
function coefOf(meta: FitMeta, name: string): number {
  return meta.coefficients.find((c) => c.name === name)?.value ?? Number.NaN;
}

/** ‖∇F(x, y)‖（∇F 分量由 meta 系数算：∂F/∂x = a1 + 2a3·x + a4·y，∂F/∂y = a2 + a4·x + 2a5·y） */
function implicitGradNorm(meta: FitMeta, x: number, y: number): number {
  return Math.hypot(
    coefOf(meta, 'a1') + 2 * coefOf(meta, 'a3') * x + coefOf(meta, 'a4') * y,
    coefOf(meta, 'a2') + coefOf(meta, 'a4') * x + 2 * coefOf(meta, 'a5') * y,
  );
}

/** 权威公式（DATA §4.5）的一阶几何距离：d = |F| / max(‖∇F‖, 1e-9·scale) */
function geoDistance(meta: FitMeta, x: number, y: number, scale: number): number {
  return Math.abs(evaluateImplicitF(meta, x, y)) / Math.max(implicitGradNorm(meta, x, y), 1e-9 * scale);
}

/** 点到线段距离（debug 内实现，核对逻辑不是被测逻辑） */
function pointSegDist(px: number, py: number, s: CurveSegment): number {
  const dx = s.x1 - s.x0;
  const dy = s.y1 - s.y0;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - s.x0) * dx + (py - s.y0) * dy) / len2;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - (s.x0 + t * dx), py - (s.y0 + t * dy));
}

/** 点到线段集合的最近距离 */
function minDistToSegments(px: number, py: number, segs: readonly CurveSegment[]): number {
  let m = Number.POSITIVE_INFINITY;
  for (const s of segs) m = Math.min(m, pointSegDist(px, py, s));
  return m;
}

/** 全部线段端点在视口内（±1e-9 容差） */
function allEndpointsIn(view: ViewRange, segs: readonly CurveSegment[]): boolean {
  for (const s of segs) {
    for (const [x, y] of [[s.x0, s.y0], [s.x1, s.y1]] as const) {
      if (!(x >= view.xMin - 1e-9 && x <= view.xMax + 1e-9 && y >= view.yMin - 1e-9 && y <= view.yMax + 1e-9)) {
        return false;
      }
    }
  }
  return true;
}

/** 不抛错防御包装：fn 抛错 → 记 FAIL；否则交给判定函数 */
function callSafe(fn: () => unknown): { threw: false; value: unknown } | { threw: true; msg: string } {
  try {
    return { threw: false, value: fn() };
  } catch (e) {
    return { threw: true, msg: e instanceof Error ? e.message : String(e) };
  }
}

/** 不抛错且结果为 NaN */
function nanNoThrowCheck(name: string, tag: string, fn: () => unknown): void {
  const r = callSafe(fn);
  const ok = !r.threw && typeof r.value === 'number' && Number.isNaN(r.value);
  report(
    name,
    ok,
    r.threw ? `抛错 ${r.msg}（期望不抛错且 NaN）` : `实得 ${String(r.value)}（期望不抛错且 NaN）`,
  );
}

/** 不抛错且结果为空数组 */
function emptyNoThrowCheck(name: string, tag: string, fn: () => unknown): void {
  const r = callSafe(fn);
  const ok = !r.threw && Array.isArray(r.value) && r.value.length === 0;
  report(
    name,
    ok,
    r.threw ? `抛错 ${r.msg}（期望不抛错且空数组）` : `实得长度 ${Array.isArray(r.value) ? r.value.length : String(r.value)}（期望不抛错且空数组）`,
  );
}

/** 不抛错且结果 wRe/wIm 均 NaN */
function nanWNoThrowCheck(name: string, tag: string, fn: () => unknown): void {
  const r = callSafe(fn);
  const w = !r.threw && typeof r.value === 'object' && r.value !== null ? (r.value as { wRe: number; wIm: number }) : null;
  const ok = w !== null && Number.isNaN(w.wRe) && Number.isNaN(w.wIm);
  report(
    name,
    ok,
    r.threw ? `抛错 ${r.msg}（期望不抛错且 { NaN, NaN }）` : `实得 { wRe: ${String(w?.wRe)}, wIm: ${String(w?.wIm)} }（期望不抛错且均 NaN）`,
  );
}

const VIEW_G08: ViewRange = { xMin: -1.5, xMax: 1.5, yMin: -1.5, yMax: 1.5 };

// ============================================================
// 一、G-01..G-04 多项式族（constant/linear/quadratic/cubic）+ evaluateFit
// ============================================================
console.log('\n一、G-01..G-04 多项式族 + evaluateFit:');

const metaG01: FitMeta = (() => {
  const p = preprocess([real2('g1', 1, 2), real2('g2', 2, 2), real2('g3', 3, 2)]);
  const ctx = buildCtx(FIT_TYPE.CONSTANT, p);
  eqCheck('G-01 scale = scaleFor(\'constant\') = 2', '3 点 y≡2', ctx.scale, 2);
  const rec = solveConstant(ctx, p.points);
  eqCheck("G-01 type === 'constant'", 'y≡2 3 点', rec.type, 'constant');
  eqCheck("G-01 confidence === 'exact'", 'y≡2 3 点', rec.confidence, 'exact');
  numCheck('G-01 系数 c ≈ 2', 'y≡2 3 点', coefOf(toFitMeta(rec, 3), 'c'), 2, 1e-9);
  return toFitMeta(rec, 3);
})();

const metaG02: FitMeta = (() => {
  const p = preprocess([real2('g1', 0, 1), real2('g2', 1, 3), real2('g3', 2, 5)]);
  const ctx = buildCtx(FIT_TYPE.LINEAR, p);
  eqCheck('G-02 scale = scaleFor(\'linear\') = 5', 'y=2x+1 3 点', ctx.scale, 5);
  const rec = solvePolynomial(ctx, p.points, 1);
  eqCheck("G-02 type === 'linear'", 'y=2x+1 3 点', rec.type, 'linear');
  eqCheck('G-02 order === 1', 'y=2x+1 3 点', rec.order, 1);
  eqCheck("G-02 confidence === 'exact'", 'y=2x+1 3 点', rec.confidence, 'exact');
  return toFitMeta(rec, 3);
})();

const metaG03: FitMeta = (() => {
  const p = preprocess([real2('g1', -1, 1), real2('g2', 0, 0), real2('g3', 1, 1), real2('g4', 2, 4)]);
  const ctx = buildCtx(FIT_TYPE.QUADRATIC, p);
  eqCheck('G-03 scale = scaleFor(\'quadratic\') = 4', 'y=x² 4 点', ctx.scale, 4);
  const rec = solvePolynomial(ctx, p.points, 2);
  eqCheck("G-03 type === 'quadratic'", 'y=x² 4 点', rec.type, 'quadratic');
  eqCheck('G-03 order === 2', 'y=x² 4 点', rec.order, 2);
  eqCheck("G-03 confidence === 'exact'", 'y=x² 4 点', rec.confidence, 'exact');
  return toFitMeta(rec, 4);
})();

const metaG04: FitMeta = (() => {
  const p = preprocess([real2('g1', -2, -6), real2('g2', -1, 0), real2('g3', 0, 0), real2('g4', 1, 0), real2('g5', 2, 6)]);
  const ctx = buildCtx(FIT_TYPE.CUBIC, p);
  eqCheck('G-04 scale = scaleFor(\'cubic\') = 6', 'y=x³−x 5 点', ctx.scale, 6);
  const rec = solvePolynomial(ctx, p.points, 3);
  eqCheck("G-04 type === 'cubic'", 'y=x³−x 5 点', rec.type, 'cubic');
  eqCheck('G-04 order === 3', 'y=x³−x 5 点', rec.order, 3);
  eqCheck("G-04 confidence === 'exact'", 'y=x³−x 5 点', rec.confidence, 'exact');
  return toFitMeta(rec, 5);
})();

{
  const tag1 = 'G-01 evaluateFit';
  numCheck('G-01 x=0 → 2', tag1, evaluateFit(metaG01, 0), 2, 1e-9);
  numCheck('G-01 x=−5 → 2', tag1, evaluateFit(metaG01, -5), 2, 1e-9);
  numCheck('G-01 x=100 → 2', tag1, evaluateFit(metaG01, 100), 2, 1e-9);
  const tag2 = 'G-02 evaluateFit';
  numCheck('G-02 x=−1 → −1', tag2, evaluateFit(metaG02, -1), -1, 1e-9);
  numCheck('G-02 x=0.5 → 2', tag2, evaluateFit(metaG02, 0.5), 2, 1e-9);
  numCheck('G-02 x=10 → 21', tag2, evaluateFit(metaG02, 10), 21, 1e-9);
  const tag3 = 'G-03 evaluateFit';
  numCheck('G-03 x=−2 → 4', tag3, evaluateFit(metaG03, -2), 4, 1e-9);
  numCheck('G-03 x=0.5 → 0.25', tag3, evaluateFit(metaG03, 0.5), 0.25, 1e-9);
  numCheck('G-03 x=3 → 9', tag3, evaluateFit(metaG03, 3), 9, 1e-9);
  const tag4 = 'G-04 evaluateFit';
  numCheck('G-04 x=−0.5 → 0.375', tag4, evaluateFit(metaG04, -0.5), 0.375, 1e-9);
  numCheck('G-04 x=1.5 → 1.875', tag4, evaluateFit(metaG04, 1.5), 1.875, 1e-9);
  numCheck('G-04 x=3 → 24', tag4, evaluateFit(metaG04, 3), 24, 1e-9);
}

// ============================================================
// 二、G-05 初等复合（13 点 x=k·π/6，y=sin(x)；exact 记录 template ∈ {sin, cos}，不写死模板名）
// ============================================================
console.log('\n二、G-05 初等复合 + evaluateFit:');

const metaG05: FitMeta = (() => {
  const pts: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) pts.push(real2(`g${k}`, (k * Math.PI) / 6, Math.sin((k * Math.PI) / 6)));
  const p = preprocess(pts);
  const ctx = buildCtx(FIT_TYPE.ELEMENTARY, p);
  eqCheck('G-05 scale = scaleFor(\'elementary\') = 1', 'sin 一个周期 13 点', ctx.scale, 1);
  const cands = solveElementary(ctx, p.points);
  eqCheck('G-05 记录条数 === 17', 'sin 一个周期 13 点', cands.length, 17);
  const exact = cands.filter(
    (c) => c.confidence === FIT_CONFIDENCE.EXACT && (c.template === 'sin' || c.template === 'cos'),
  );
  report('G-05 sin/cos exact 记录存在（不写死模板名）', exact.length >= 1, `实得 ${exact.length} 条（期望 ≥ 1）`);
  const rec = exact[0];
  if (rec === undefined) {
    // 不可达（sin/cos 恒 exact）；防御性回退空 meta，后续断言自然 FAIL 指向此处
    return manualMeta({ type: FIT_TYPE.ELEMENTARY, template: 'sin', coefficients: [] });
  }
  eqCheck("G-05 type === 'elementary' 且 order === null", 'sin 一个周期 13 点', `${rec.type}/${fmtU(rec.order)}`, 'elementary/null');
  eqCheck('G-05 paramCount === 3 且系数名 a,b,c', 'sin 一个周期 13 点', `${rec.paramCount}/${rec.coefficients.map((c) => c.name).join(',')}`, '3/a,b,c');
  return toFitMeta(rec, 13);
})();

{
  const tag = 'G-05 evaluateFit';
  numCheck('G-05 x=π/2 → 1', tag, evaluateFit(metaG05, Math.PI / 2), 1, 1e-9);
  report('G-05 x=π → |实得| ≤ 1e-6', Math.abs(evaluateFit(metaG05, Math.PI)) <= 1e-6, `实得 ${evaluateFit(metaG05, Math.PI)}（期望 |实得| ≤ 1e-6）`);
  numCheck('G-05 x=3π/2 → −1', tag, evaluateFit(metaG05, (3 * Math.PI) / 2), -1, 1e-9);
  numCheck('G-05 x=π/4 → 0.7071067811865476', tag, evaluateFit(metaG05, Math.PI / 4), 0.7071067811865476, 1e-9);
}

// ============================================================
// 三、G-06 傅里叶（13 点 y=sin(x)+0.5·sin(3x)，scale=1.5，terms=3 记录）
// ============================================================
console.log('\n三、G-06 傅里叶 + evaluateFit:');

const metaG06: FitMeta = (() => {
  const pts: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    const x = (k * Math.PI) / 6;
    pts.push(real2(`g6-${k}`, x, Math.sin(x) + 0.5 * Math.sin(3 * x)));
  }
  const ctx = mkCtx(1.5);
  eqCheck('G-06 scale 写死 1.5', '双谐波 13 点', ctx.scale, 1.5);
  const cands = solveFourier(ctx, pts, null);
  const rec = cands.find((c) => c.terms === 3);
  eqCheck('G-06 terms=3 记录存在', '双谐波 13 点', rec !== undefined, true);
  if (rec === undefined) {
    return manualMeta({
      type: FIT_TYPE.FOURIER,
      terms: 3,
      coefficients: [{ name: 'a0', value: 0 }, { name: 's1', value: 1 }, { name: 's3', value: 0.5 }],
      domain: { xMin: 0, xMax: 2 * Math.PI, yMin: null, yMax: null },
    });
  }
  eqCheck("G-06 type === 'fourier' 且 order === null", '双谐波 13 点', `${rec.type}/${fmtU(rec.order)}`, 'fourier/null');
  eqCheck("G-06 confidence === 'exact'", '双谐波 13 点', rec.confidence, 'exact');
  numCheck('G-06 domain.xMin ≈ 0（相位原点 a）', '双谐波 13 点', rec.domain?.xMin ?? Number.NaN, 0, 1.5e-6);
  numCheck('G-06 domain.xMax ≈ 2π（相位端点 b）', '双谐波 13 点', rec.domain?.xMax ?? Number.NaN, 2 * Math.PI, 1.5e-6);
  return toFitMeta(rec, 13);
})();

{
  const tag = 'G-06 evaluateFit';
  numCheck('G-06 x=π/12 → 0.6123724356957945', tag, evaluateFit(metaG06, Math.PI / 12), 0.6123724356957945, 1e-9);
  numCheck('G-06 x=π/4 → 1.0606601717798214', tag, evaluateFit(metaG06, Math.PI / 4), 1.0606601717798214, 1e-9);
  numCheck('G-06 x=5π/12 → 0.6123724356957945', tag, evaluateFit(metaG06, (5 * Math.PI) / 12), 0.6123724356957945, 1e-9);
}

// ============================================================
// 四、G-07 反函数（x = y² + y，5 点；evaluateInverseX）
// ============================================================
console.log('\n四、G-07 反函数 + evaluateInverseX:');

const metaG07: FitMeta = (() => {
  const pts: RawPoint[] = [real2('g1', 0, 0), real2('g2', 2, 1), real2('g3', 6, 2), real2('g4', 12, 3), real2('g5', 20, 4)];
  const p = preprocess(pts);
  const ctx = buildCtx(FIT_TYPE.INVERSE, p);
  eqCheck('G-07 scale = scaleFor(\'inverse\') = scaleX = 20', 'x=y²+y 5 点', ctx.scale, 20);
  const rec = solveInverse(ctx, p.points);
  eqCheck("G-07 type === 'inverse'", 'x=y²+y 5 点', rec.type, 'inverse');
  eqCheck('G-07 order === 2 且 template === null', 'x=y²+y 5 点', `${fmtU(rec.order)},${fmtU(rec.template)}`, '2,null');
  eqCheck("G-07 confidence === 'exact'", 'x=y²+y 5 点', rec.confidence, 'exact');
  return toFitMeta(rec, 5);
})();

{
  const tag = 'G-07 evaluateInverseX';
  numCheck('G-07 y=0.5 → 0.75', tag, evaluateInverseX(metaG07, 0.5), 0.75, 2e-5);
  numCheck('G-07 y=2.5 → 8.75', tag, evaluateInverseX(metaG07, 2.5), 8.75, 2e-5);
  numCheck('G-07 y=3.5 → 15.75', tag, evaluateInverseX(metaG07, 3.5), 15.75, 2e-5);
}

// ============================================================
// 五、G-08 隐函数（单位圆 8 点）：evaluateImplicitF 健康性 + sampleImplicitContour
// ============================================================
console.log('\n五、G-08 隐函数（evaluateImplicitF + sampleImplicitContour）:');

const metaG08: FitMeta = (() => {
  const s = 0.7071067811865476;
  const pts: RawPoint[] = [
    real2('g1', 1, 0),
    real2('g2', s, s),
    real2('g3', 0, 1),
    real2('g4', -s, s),
    real2('g5', -1, 0),
    real2('g6', -s, -s),
    real2('g7', 0, -1),
    real2('g8', s, -s),
  ];
  const p = preprocess(pts);
  const ctx = buildCtx(FIT_TYPE.IMPLICIT, p);
  eqCheck('G-08 scale = max(scaleX, scaleY) = 1', '单位圆 8 点', ctx.scale, 1);
  const rec = solveImplicit(ctx, p.points);
  eqCheck("G-08 type === 'implicit'", '单位圆 8 点', rec.type, 'implicit');
  eqCheck('G-08 order === 2', '单位圆 8 点', rec.order, 2);
  eqCheck("G-08 confidence === 'exact'", '单位圆 8 点', rec.confidence, 'exact');
  return toFitMeta(rec, 8);
})();

{
  const tag = 'G-08 evaluateImplicitF';
  // 权威公式 d = |F| / max(‖∇F‖, 1e-9·scale)；∇F 由 meta 系数算（健康性抽样，TEST.md G-08）
  numCheck('G-08 (0.6, 0.8) d = |F|/‖∇F‖ ≤ 1e-6', tag, geoDistance(metaG08, 0.6, 0.8, metaG08.scale), 0, 1e-6);
  numCheck('G-08 (0.6, −0.8) d = |F|/‖∇F‖ ≤ 1e-6', tag, geoDistance(metaG08, 0.6, -0.8, metaG08.scale), 0, 1e-6);
  // (0,0)：∇F(0,0) ≈ 0 → floor 1e-9·scale 生效 → d ≈ 5.77e8（远离曲线健康性；TEST.md 的 ≈0.5 系
  // 非权威口径笔误，分诊结论沿 debug-fit-implicit.ts 文件头注释 3：按权威口径断言 d ≥ 1e6）
  const d00 = geoDistance(metaG08, 0, 0, metaG08.scale);
  report('G-08 (0,0) 远离曲线：d = |F|/floor ≥ 1e6（权威口径）', d00 >= 1e6, `实得 d = ${d00}（期望 ≥ 1e6）`);

  // 等值线：view = [-1.5,1.5]²、stepPx = 3/128
  const segs1 = sampleImplicitContour(metaG08, VIEW_G08, 3 / 128);
  report('等值线输出线段非空', segs1.length > 0, `实得 ${segs1.length} 条线段（期望 > 0）`);
  numCheck('等值线：点 (1,0) 到最近线段距离 ≤ 0.02', 'G-08 meta + view [-1.5,1.5]² + stepPx=3/128', minDistToSegments(1, 0, segs1), 0, 0.02);
  numCheck('等值线：点 (0,1) 到最近线段距离 ≤ 0.02', 'G-08 meta + view [-1.5,1.5]² + stepPx=3/128', minDistToSegments(0, 1, segs1), 0, 0.02);
  eqCheck('等值线：全部线段端点在视口内', 'G-08 meta + view [-1.5,1.5]²', allEndpointsIn(VIEW_G08, segs1), true);
  report(
    '等值线返回值冻结（数组 + 线段对象）',
    Object.isFrozen(segs1) && segs1.length > 0 && segs1[0] !== undefined && Object.isFrozen(segs1[0]),
    'Object.isFrozen(segments/segment)',
  );
  const segs2 = sampleImplicitContour(metaG08, VIEW_G08, 3 / 128);
  eqCheck('等值线两次输出 JSON.stringify 逐字节 ===', 'G-08 meta + view [-1.5,1.5]² + stepPx=3/128', JSON.stringify(segs1) === JSON.stringify(segs2), true);
}

// ============================================================
// 六、G-09 多元（z = 1 + 2x + 3y，8 点 real3，scale=9；阶 1 记录；evaluateMultivariateZ）
// ============================================================
console.log('\n六、G-09 多元 + evaluateMultivariateZ:');

const metaG09: FitMeta = (() => {
  const geo: readonly [number, number, number][] = [
    [0, 0, 1], [1, 0, 3], [0, 1, 4], [1, 1, 6], [2, 0, 5], [0, 2, 7], [2, 1, 8], [1, 2, 9],
  ];
  const pts: RawPoint[] = geo.map(([x, y, z], i) => real3(`g9-${i}`, x, y, z));
  const ctx = mkCtx(9);
  eqCheck('G-09 scale 写死 9（= scaleZ）', 'z=1+2x+3y 8 点', ctx.scale, 9);
  const cands = solveMultivariate(ctx, pts);
  const rec = cands.find((c) => c.order === 1);
  eqCheck('G-09 阶 1 记录存在', 'z=1+2x+3y 8 点', rec !== undefined, true);
  if (rec === undefined) {
    return manualMeta({ type: FIT_TYPE.MULTIVARIATE, order: 1, coefficients: [] });
  }
  eqCheck("G-09 type === 'multivariate' 且 terms === null", 'z=1+2x+3y 8 点', `${rec.type}/${fmtU(rec.terms)}`, 'multivariate/null');
  eqCheck("G-09 confidence === 'exact'", 'z=1+2x+3y 8 点', rec.confidence, 'exact');
  return toFitMeta(rec, 8);
})();

{
  const tag = 'G-09 evaluateMultivariateZ';
  numCheck('G-09 (x=3, y0=1) → 10', tag, evaluateMultivariateZ(metaG09, 3, 1), 10, 9e-6);
  numCheck('G-09 (x=0.5, y0=0.5) → 3.5', tag, evaluateMultivariateZ(metaG09, 0.5, 0.5), 3.5, 9e-6);
}

// ============================================================
// 七、G-10 复变（w = z，5 点 complex，scale=2；阶 1 记录；evaluateComplexProjection）
// ============================================================
console.log('\n七、G-10 复变 + evaluateComplexProjection:');

const metaG10: FitMeta = (() => {
  const geo: readonly [number, number][] = [[1, 0], [0, 1], [1, 1], [2, 0], [0, 2]];
  const pts: RawPoint[] = geo.map(([x, y], i) => cxIdentity(`g10-${i}`, x, y));
  const ctx = mkCtx(2);
  eqCheck('G-10 scale 写死 2（= scaleW）', 'w=z 5 点', ctx.scale, 2);
  const cands = solveComplex(ctx, pts);
  const rec = cands.find((c) => c.order === 1);
  eqCheck('G-10 阶 1 记录存在', 'w=z 5 点', rec !== undefined, true);
  if (rec === undefined) {
    return manualMeta({ type: FIT_TYPE.COMPLEX, order: 1, coefficients: [] });
  }
  eqCheck("G-10 type === 'complex' 且 terms === null", 'w=z 5 点', `${rec.type}/${fmtU(rec.terms)}`, 'complex/null');
  eqCheck("G-10 confidence === 'exact'", 'w=z 5 点', rec.confidence, 'exact');
  return toFitMeta(rec, 5);
})();

{
  const tag = 'G-10 evaluateComplexProjection';
  const w3 = evaluateComplexProjection(metaG10, 3);
  numCheck('G-10 zRe=3 → wRe ≈ 3', tag, w3.wRe, 3, 2e-6);
  numCheck('G-10 zRe=3 → wIm ≈ 0（bIm=0）', tag, w3.wIm, 0, 2e-6);
  const wM1 = evaluateComplexProjection(metaG10, -1);
  numCheck('G-10 zRe=−1 → wRe ≈ −1', tag, wM1.wRe, -1, 2e-6);
  numCheck('G-10 zRe=−1 → wIm ≈ 0（bIm=0）', tag, wM1.wIm, 0, 2e-6);
  report('G-10 返回对象冻结', Object.isFrozen(w3), 'Object.isFrozen(w)');
}

// ============================================================
// 八、附加段：C-16 截断误差证明 + 合成 exp 模板 + 合成 complex 阶 2
// ============================================================
console.log('\n八、附加段（C-16 截断误差 / 合成 exp / 合成 complex 阶 2）:');
{
  // 1. C-16：渲染必须用双精度系数直接求值；expression 是 6 位有效数字截断串，重解析引入误差。
  //    scale 写死 1235 → ε = EPSILON_SCALE × 1235 = 1.235e-3；x=2 处两路求值差 ≈ 4.2e-3 > ε。
  const metaC16 = manualMeta({
    type: FIT_TYPE.LINEAR,
    order: 1,
    coefficients: [
      { name: 'a0', value: 0.123456789 },
      { name: 'a1', value: 1234.567891 },
    ],
    expression: 'y = 0.123457 + 1234.57*x',
    scale: 1235,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE * 1235,
  });
  const epsC16 = FIT_THRESHOLDS.EPSILON_SCALE * 1235;
  const viaCoef = evaluateFit(metaC16, 2);
  const viaExpr = parseExpression(metaC16.expression, ['x']).evaluate({ x: 2 });
  report(
    'C-16 |evaluateFit − parseExpression(expression)| > ε（6 位截断误差证明）',
    Math.abs(viaCoef - viaExpr) > epsC16,
    `实得差 = ${Math.abs(viaCoef - viaExpr)}（期望 > ε = ${epsC16}）`,
  );
  numCheck('C-16 |evaluateFit − 双精度手算 a0+a1·x| ≤ ε', 'x=2', viaCoef, 0.123456789 + 1234.567891 * 2, epsC16);

  // 2. 合成 exp 模板（DATA §8.3 示例 y = 2.5·e^(0.5·x)）；期望 = 2.5·e^0.5（任务原文 4.120114742576… 系笔误）
  const metaExp = manualMeta({
    type: FIT_TYPE.ELEMENTARY,
    template: 'exp',
    coefficients: [
      { name: 'a', value: 2.5 },
      { name: 'b', value: 0.5 },
    ],
  });
  numCheck('合成 exp x=1 → 2.5·e^0.5 = 4.121803176750321', 'evaluateFit', evaluateFit(metaExp, 1), 4.121803176750321, 1e-9);

  // 3. 合成 complex 阶 2（Im(z)=0 口径）：wRe = bRe·zRe + cRe·zRe² = 2 + 0.2·4 = 2.8；wIm = bIm·zRe = 1
  const metaCx2 = manualMeta({
    type: FIT_TYPE.COMPLEX,
    order: 2,
    coefficients: [
      { name: 'aRe', value: 0 },
      { name: 'aIm', value: 0 },
      { name: 'bRe', value: 1 },
      { name: 'bIm', value: 0.5 },
      { name: 'cRe', value: 0.2 },
      { name: 'cIm', value: 0 },
    ],
  });
  const w2 = evaluateComplexProjection(metaCx2, 2);
  numCheck('合成 complex 阶2 zRe=2 → wRe = 2.8', 'evaluateComplexProjection', w2.wRe, 2.8, 1e-9);
  numCheck('合成 complex 阶2 zRe=2 → wIm = 1', 'evaluateComplexProjection', w2.wIm, 1, 1e-9);
  report('合成 complex 阶2 返回对象冻结', Object.isFrozen(w2), 'Object.isFrozen(w)');
}

// ============================================================
// 九、防御段（不抛错且 NaN / 空数组；错误 type / 缺系数 / 未知模板 / domain 全 null / 非有限入参）
// ============================================================
console.log('\n九、防御段（不抛错且 NaN / 空数组）:');
{
  const tag = '防御';
  // 错误 type（evaluateFit 仅支持 constant/linear/quadratic/cubic/elementary/fourier）
  nanNoThrowCheck('evaluateFit(inverse meta) → NaN', tag, () => evaluateFit(metaG07, 1));
  nanNoThrowCheck('evaluateFit(implicit meta) → NaN', tag, () => evaluateFit(metaG08, 1));
  nanNoThrowCheck('evaluateFit(multivariate meta) → NaN', tag, () => evaluateFit(metaG09, 1));
  nanNoThrowCheck('evaluateFit(complex meta) → NaN', tag, () => evaluateFit(metaG10, 1));
  nanNoThrowCheck('evaluateInverseX(linear meta) → NaN', tag, () => evaluateInverseX(metaG02, 0.5));
  nanNoThrowCheck('evaluateImplicitF(linear meta) → NaN', tag, () => evaluateImplicitF(metaG02, 0, 0));
  nanNoThrowCheck('evaluateMultivariateZ(linear meta) → NaN', tag, () => evaluateMultivariateZ(metaG02, 0, 0));
  nanWNoThrowCheck('evaluateComplexProjection(linear meta) → { NaN, NaN } 且冻结', tag, () => evaluateComplexProjection(metaG02, 0));
  emptyNoThrowCheck('sampleImplicitContour(linear meta) → 空数组', tag, () => sampleImplicitContour(metaG02, VIEW_G08, 0.1));

  // 缺系数
  nanNoThrowCheck('evaluateFit(linear 缺全部系数) → NaN', tag, () => evaluateFit(manualMeta({ type: FIT_TYPE.LINEAR, order: 1, coefficients: [] }), 1));
  nanNoThrowCheck('evaluateFit(constant 缺 c) → NaN', tag, () => evaluateFit(manualMeta({ type: FIT_TYPE.CONSTANT, coefficients: [] }), 1));
  nanNoThrowCheck('evaluateImplicitF(缺系数) → NaN', tag, () => evaluateImplicitF(manualMeta({ type: FIT_TYPE.IMPLICIT, coefficients: [] }), 0, 0));
  nanNoThrowCheck('evaluateMultivariateZ(阶2 缺 d/e/f) → NaN', tag, () =>
    evaluateMultivariateZ(manualMeta({ type: FIT_TYPE.MULTIVARIATE, order: 2, coefficients: [{ name: 'a', value: 1 }, { name: 'b', value: 1 }, { name: 'c', value: 1 }] }), 1, 1),
  );
  nanNoThrowCheck('evaluateComplexProjection(缺 bRe/bIm) → NaN', tag, () =>
    evaluateComplexProjection(manualMeta({ type: FIT_TYPE.COMPLEX, order: 1, coefficients: [{ name: 'aRe', value: 0 }, { name: 'aIm', value: 0 }] }), 1).wRe,
  );

  // 未知模板名
  nanNoThrowCheck('evaluateFit(未知模板) → NaN', tag, () =>
    evaluateFit(manualMeta({ type: FIT_TYPE.ELEMENTARY, template: 'bogus', coefficients: [{ name: 'a', value: 1 }, { name: 'b', value: 1 }, { name: 'c', value: 0 }] }), 1),
  );
  nanNoThrowCheck('evaluateInverseX(未知模板) → NaN', tag, () =>
    evaluateInverseX(manualMeta({ type: FIT_TYPE.INVERSE, template: 'bogus', coefficients: [{ name: 'a', value: 1 }, { name: 'b', value: 1 }, { name: 'c', value: 0 }] }), 1),
  );

  // order / terms / domain 缺失
  nanNoThrowCheck('evaluateFit(linear order=null) → NaN', tag, () =>
    evaluateFit(manualMeta({ type: FIT_TYPE.LINEAR, order: null, coefficients: [{ name: 'a0', value: 1 }, { name: 'a1', value: 1 }] }), 1),
  );
  nanNoThrowCheck('evaluateInverseX(多项式 order=null) → NaN', tag, () =>
    evaluateInverseX(manualMeta({ type: FIT_TYPE.INVERSE, order: null, coefficients: [] }), 1),
  );
  nanNoThrowCheck('evaluateFit(fourier terms=null) → NaN', tag, () =>
    evaluateFit(manualMeta({ type: FIT_TYPE.FOURIER, terms: null, coefficients: [{ name: 'a0', value: 0 }, { name: 's1', value: 1 }], domain: { xMin: 0, xMax: Math.PI, yMin: null, yMax: null } }), 1),
  );
  nanNoThrowCheck('evaluateFit(fourier domain 全 null) → NaN', tag, () =>
    evaluateFit(manualMeta({ type: FIT_TYPE.FOURIER, terms: 1, coefficients: [{ name: 'a0', value: 0 }, { name: 's1', value: 1 }] }), 1),
  );
  nanNoThrowCheck('evaluateMultivariateZ(order=null) → NaN', tag, () =>
    evaluateMultivariateZ(manualMeta({ type: FIT_TYPE.MULTIVARIATE, order: null, coefficients: [{ name: 'a', value: 1 }] }), 1, 1),
  );
  nanWNoThrowCheck('evaluateComplexProjection(order=null) → { NaN, NaN }', tag, () =>
    evaluateComplexProjection(manualMeta({ type: FIT_TYPE.COMPLEX, order: null, coefficients: [{ name: 'aRe', value: 0 }, { name: 'aIm', value: 0 }, { name: 'bRe', value: 1 }, { name: 'bIm', value: 0 }] }), 1),
  );

  // contour 防御：NaN / ±Infinity 视口；stepPx = NaN / 0 / 负
  emptyNoThrowCheck('sampleImplicitContour(NaN 视口) → 空数组', tag, () =>
    sampleImplicitContour(metaG08, { xMin: Number.NaN, xMax: 1.5, yMin: -1.5, yMax: 1.5 }, 0.1),
  );
  emptyNoThrowCheck('sampleImplicitContour(Infinity 视口) → 空数组', tag, () =>
    sampleImplicitContour(metaG08, { xMin: Number.NEGATIVE_INFINITY, xMax: 1.5, yMin: -1.5, yMax: 1.5 }, 0.1),
  );
  emptyNoThrowCheck('sampleImplicitContour(stepPx=NaN) → 空数组', tag, () =>
    sampleImplicitContour(metaG08, VIEW_G08, Number.NaN),
  );
  emptyNoThrowCheck('sampleImplicitContour(stepPx=0) → 空数组', tag, () => sampleImplicitContour(metaG08, VIEW_G08, 0));
  emptyNoThrowCheck('sampleImplicitContour(stepPx=−1) → 空数组', tag, () => sampleImplicitContour(metaG08, VIEW_G08, -1));

  // NaN / ±Infinity 入参 → NaN
  nanNoThrowCheck('evaluateFit(NaN) → NaN', tag, () => evaluateFit(metaG02, Number.NaN));
  nanNoThrowCheck('evaluateFit(+Infinity) → NaN', tag, () => evaluateFit(metaG02, Number.POSITIVE_INFINITY));
  nanNoThrowCheck('evaluateFit(constant, −Infinity) → NaN', tag, () => evaluateFit(metaG01, Number.NEGATIVE_INFINITY));
  nanNoThrowCheck('evaluateInverseX(NaN) → NaN', tag, () => evaluateInverseX(metaG07, Number.NaN));
  nanNoThrowCheck('evaluateImplicitF(x=NaN) → NaN', tag, () => evaluateImplicitF(metaG08, Number.NaN, 0));
  nanNoThrowCheck('evaluateImplicitF(y=Infinity) → NaN', tag, () => evaluateImplicitF(metaG08, 0, Number.POSITIVE_INFINITY));
  nanNoThrowCheck('evaluateMultivariateZ(x=NaN) → NaN', tag, () => evaluateMultivariateZ(metaG09, Number.NaN, 0));
  nanNoThrowCheck('evaluateMultivariateZ(y0=Infinity) → NaN', tag, () => evaluateMultivariateZ(metaG09, 0, Number.POSITIVE_INFINITY));
  nanWNoThrowCheck('evaluateComplexProjection(zRe=NaN) → { NaN, NaN }', tag, () => evaluateComplexProjection(metaG10, Number.NaN));
}

// ============================================================
// 十、stepPx 缺省 + 可复现
// ============================================================
console.log('\n十、stepPx 缺省 + 可复现:');
{
  const segsA = sampleImplicitContour(metaG08, VIEW_G08);
  report('stepPx 缺省：输出线段非空', segsA.length > 0, `实得 ${segsA.length} 条线段（期望 > 0；缺省步长 = max(3,3)/256）`);
  eqCheck('stepPx 缺省：全部线段端点在视口内', 'G-08 meta + view [-1.5,1.5]²', allEndpointsIn(VIEW_G08, segsA), true);
  report('stepPx 缺省：返回值冻结（数组 + 线段对象）', Object.isFrozen(segsA) && segsA.length > 0 && segsA[0] !== undefined && Object.isFrozen(segsA[0]), 'Object.isFrozen(segments/segment)');
  const segsB = sampleImplicitContour(metaG08, VIEW_G08);
  eqCheck('可复现：缺省步长两次 JSON.stringify 逐字节 ===', 'G-08 meta + view [-1.5,1.5]²', JSON.stringify(segsA) === JSON.stringify(segsB), true);
  eqCheck('可复现：G-06 evaluateFit 同输入两次结果 ===', 'x=π/4', evaluateFit(metaG06, Math.PI / 4) === evaluateFit(metaG06, Math.PI / 4), true);
}

// ============================================================
// 末行汇总（沿用仓库 debug 脚本约定）
// ============================================================
console.log('\n参数说明：');
console.log('本模块 debug 模式支持参数：无（用例内置）');

if (failCount === 0) {
  console.log('全部断言通过');
} else {
  console.log(`断言失败 ${failCount} 条:`);
  for (const f of failureList) {
    console.log(`  - ${f}`);
  }
}
