// debug/debug-fit-implicit.ts — T2.7 隐函数验收脚本（TEST.md G-08 + C-9 退化三条 + H-11 淘汰口径）
// 无参数，用例与期望值内置；ε 写死在用例里（C-11）；无随机数、无时钟（确定性逐字节可复现）。
// ctx 由 debug 侧构造：preprocess(points) → scaleFor('implicit', p) →
// ctx = { scale, epsilon: EPSILON_SCALE*scale, acceptNrmse: ACCEPT_NRMSE, failNrmse: FAIL_NRMSE, redundancyMin: REDUNDANCY_MIN }。
//
// 两处实验后偏离（任务预案内，已核实）：
// 1. C-9 退化③：任务原定对角线数据 (0,0),(1,1),(2,2),(3,3) 实测不触发——n=4 时 M 为 4×6 秩 ≤3，
//    零空间维 ≥3，SVD 最小奇异方向在零空间内由 Jacobi 基选取决定（实测返回 a4≈0.69 的混合向量，
//    |a4| > ε → 产 exact 记录而非 'degenerate'）。改用水平线 y=0 数据（实测稳定返回纯 (0,0,1,0,0,0)
//    方向：a2=1>ε、a4=a5=0 → 触发③），见「三」节注释。
// 2. H-11：任务建议 y=e^x 8 点实测 nrmse=0.000285（≤5%——几何距离 d_i 除以大梯度后圆锥曲线意外
//    贴合指数曲线）→ 按任务「换数据重试并说明」预案改用 y=sin(x), x=0..7，实测 nrmse≈0.0975 > 5%。
// 3. G-08 抽样点 (0,0) 处 d≈0.5 在权威公式（DATA §4.5：d = |F|/max(‖∇F‖, 1e-9·scale)）下不可能成立：
//    单位圆 ∇F(0,0) = (a1,a2) ≈ 0 → floor 生效 → d = |F(0,0)|/1e-9 ≈ 5.77e8。TEST.md 的 0.5 仅在
//    ‖∇F‖ 取曲线上梯度 2|a3| 的非权威口径下成立。本脚本按权威口径断言 d(0,0) ≥ 1e6（远离曲线
//    健康性），并另测 TEST.md 意图值 |F(0,0)|/(2|a3|) ≈ 0.5 留档（见「一」节注释）。
import { FIT_THRESHOLDS, FIT_TYPE, POINT_KIND } from '../src/core/appMeta';
import { solveImplicit, traceImplicitContour } from '../src/core/fit/implicit';
import { preprocess, scaleFor } from '../src/core/fit/preprocess';
import type { CandidateRecord, Preprocessed, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-implicit ===');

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

/** debug 侧构造 SolveContext（契约 C-18：scale = scaleFor('implicit', p) = max(scaleX, scaleY)） */
function buildCtx(p: Preprocessed, redundancyMin: number = FIT_THRESHOLDS.REDUNDANCY_MIN): SolveContext {
  const scale = scaleFor(FIT_TYPE.IMPLICIT, p);
  return {
    scale,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE * scale,
    acceptNrmse: FIT_THRESHOLDS.ACCEPT_NRMSE,
    failNrmse: FIT_THRESHOLDS.FAIL_NRMSE,
    redundancyMin,
  };
}

/** 按系数名取值（渲染口径：直接用双精度系数求值，DATA §11） */
function coefValue(rec: CandidateRecord, name: string): number {
  return rec.coefficients.find((c) => c.name === name)?.value ?? Number.NaN;
}

/** 用候选 coefficients 手工求 F(x, y) = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y²（不调用 solver 内部） */
function implicitF(rec: CandidateRecord, x: number, y: number): number {
  return (
    coefValue(rec, 'a0') +
    coefValue(rec, 'a1') * x +
    coefValue(rec, 'a2') * y +
    coefValue(rec, 'a3') * x * x +
    coefValue(rec, 'a4') * x * y +
    coefValue(rec, 'a5') * y * y
  );
}

/** 用候选 coefficients 手工求 ‖∇F(x, y)‖ = ‖[a1 + 2a3·x + a4·y, a2 + a4·x + 2a5·y]‖ */
function implicitGradNorm(rec: CandidateRecord, x: number, y: number): number {
  const gx = coefValue(rec, 'a1') + 2 * coefValue(rec, 'a3') * x + coefValue(rec, 'a4') * y;
  const gy = coefValue(rec, 'a2') + coefValue(rec, 'a4') * x + 2 * coefValue(rec, 'a5') * y;
  return Math.hypot(gx, gy);
}

/** 权威公式（DATA §4.5）的一阶几何距离：d = |F| / max(‖∇F‖, 1e-9·scale)，用候选系数手工重算 */
function geoDistance(rec: CandidateRecord, x: number, y: number, scale: number): number {
  return Math.abs(implicitF(rec, x, y)) / Math.max(implicitGradNorm(rec, x, y), 1e-9 * scale);
}

/** 系数向量 a 与参考向量 b 的 |余弦相似度|（SVD 符号/尺度不唯一，G-08 口径） */
function absCosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    na += (a[i] ?? 0) ** 2;
    nb += (b[i] ?? 0) ** 2;
  }
  return Math.abs(dot) / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 点到线段距离（debug 内实现） */
function pointSegDist(px: number, py: number, s: { x1: number; y1: number; x2: number; y2: number }): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - s.x1) * dx + (py - s.y1) * dy) / len2;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

/** 点到线段集合的最近距离 */
function minDistToSegments(px: number, py: number, segs: readonly { x1: number; y1: number; x2: number; y2: number }[]): number {
  let m = Number.POSITIVE_INFINITY;
  for (const s of segs) m = Math.min(m, pointSegDist(px, py, s));
  return m;
}

/** G-08 输入：8 点单位圆（TEST.md G-08 原文，√½ = 0.7071067811865476） */
function g08Points(): RawPoint[] {
  const s = 0.7071067811865476;
  return [
    real2('g1', 1, 0),
    real2('g2', s, s),
    real2('g3', 0, 1),
    real2('g4', -s, s),
    real2('g5', -1, 0),
    real2('g6', -s, -s),
    real2('g7', 0, -1),
    real2('g8', s, -s),
  ];
}

// ============================================================
// 一、G-08 主用例：8 点单位圆；scale = max(scaleX, scaleY) = 1、ε = 1e-6
// ============================================================
console.log('\n一、G-08 主用例（单位圆 8 点）:');
const recG08: CandidateRecord = (() => {
  const pG08 = preprocess(g08Points());
  const ctxG08 = buildCtx(pG08);
  eqCheck('G-08 scale = max(scaleX, scaleY) = 1', '单位圆 8 点', ctxG08.scale, 1);
  eqCheck('G-08 epsilon = EPSILON_SCALE × 1 = 1e-6', '单位圆 8 点', ctxG08.epsilon, 1e-6);
  const rec = solveImplicit(ctxG08, pG08.points);
  eqCheck("G-08 type === 'implicit'", '单位圆 8 点', rec.type, 'implicit');
  eqCheck('G-08 order === 2', '单位圆 8 点', rec.order, 2);
  eqCheck('G-08 paramCount === 5（6 系数因 ‖a‖=1 归一化少 1 个自由度，H-6）', '单位圆 8 点', rec.paramCount, 5);
  eqCheck("G-08 confidence === 'exact'", '单位圆 8 点', rec.confidence, 'exact');
  eqCheck('G-08 redundant === false（n=8 ≥ 6）', '单位圆 8 点', rec.redundant, false);
  eqCheck('G-08 applicable === true', '单位圆 8 点', rec.applicable, true);
  eqCheck('G-08 skipReason === null', '单位圆 8 点', fmtU(rec.skipReason), 'null');
  eqCheck('G-08 scale === 1', '单位圆 8 点', rec.scale, 1);
  eqCheck('G-08 epsilon === 1e-6', '单位圆 8 点', rec.epsilon, 1e-6);
  eqCheck('G-08 terms === null 且 template === null', '单位圆 8 点', `${fmtU(rec.terms)},${fmtU(rec.template)}`, 'null,null');
  eqCheck("G-08 key === 'implicit'", '单位圆 8 点', rec.key, 'implicit');
  eqCheck('G-08 domain 四字段全 null（全局）', '单位圆 8 点', `${fmtU(rec.domain?.xMin)},${fmtU(rec.domain?.xMax)},${fmtU(rec.domain?.yMin)},${fmtU(rec.domain?.yMax)}`, 'null,null,null,null');
  eqCheck('G-08 nrmse === 0（精确通过记 0 约定）', '单位圆 8 点', rec.nrmse, 0);
  numCheck('G-08 r2 ≈ 1', '单位圆 8 点', rec.r2 ?? -1, 1, 1e-9);
  report('G-08 maxResidual ≤ 1e-6（ε 写死）', (rec.maxResidual ?? 1) <= 1e-6, `实得 maxResidual = ${rec.maxResidual}（期望 ≤ 1e-6）`);
  eqCheck('G-08 coefficients 6 个（a0…a5）', '单位圆 8 点', rec.coefficients.map((c) => c.name).join(','), 'a0,a1,a2,a3,a4,a5');
  report('G-08 返回值冻结（记录/coefficients/notes/domain）', Object.isFrozen(rec) && Object.isFrozen(rec.coefficients) && Object.isFrozen(rec.notes) && Object.isFrozen(rec.domain), 'Object.isFrozen(record/coefficients/notes/domain)');

  // 系数向量余弦相似度（SVD 符号/尺度不唯一，不逐项相等）
  const aSolved = rec.coefficients.map((c) => c.value);
  const aTrue = [-1, 0, 0, 1, 0, 1];
  const cos = absCosine(aSolved, aTrue);
  report('G-08 |cos(a, a_true)| > 0.999（a_true = (−1,0,0,1,0,1)）', cos > 0.999, `实得 |cos| = ${cos}（期望 > 0.999）`);

  // expression 规范式（a0→a5 顺序、6 位有效数字、跳过近零项；符号约定使 a0 > 0）
  eqCheck(
    'G-08 expression === \'0.57735 - 0.57735*x^2 - 0.57735*y^2 = 0\'',
    '单位圆 8 点',
    rec.expression ?? '(缺)',
    '0.57735 - 0.57735*x^2 - 0.57735*y^2 = 0',
  );

  // 代数残差/几何距离抽样（用候选 coefficients 手工按权威公式重算，不调用 solver 内部）
  numCheck('G-08 (0.6, 0.8) 几何距离 d ≤ 1e-6', 'coefficients', geoDistance(rec, 0.6, 0.8, ctxG08.scale), 0, 1e-6);
  numCheck('G-08 (0.6, −0.8) 几何距离 d ≤ 1e-6', 'coefficients', geoDistance(rec, 0.6, -0.8, ctxG08.scale), 0, 1e-6);
  // (0, 0)：∇F(0,0) = (a1, a2) ≈ 0 → floor 1e-9·scale 生效 → d = |F(0,0)|/1e-9 ≈ 5.77e8。
  // TEST.md G-08 写 d ≈ 0.5，仅在该点梯度取曲线上值 2|a3| 的非权威口径下成立（偏离见文件头注释 3）。
  report('G-08 (0,0) ‖∇F‖ < floor 1e-9（梯度在圆心退化为零）', implicitGradNorm(rec, 0, 0) < 1e-9, `实得 ‖∇F(0,0)‖ = ${implicitGradNorm(rec, 0, 0)}（期望 < 1e-9）`);
  const d00 = geoDistance(rec, 0, 0, ctxG08.scale);
  report('G-08 (0,0) 远离曲线：d = |F|/floor ≈ 5.77e8 ≥ 1e6（权威口径，TEST.md 的 0.5 系笔误口径，见文件头）', d00 >= 1e6, `实得 d = ${d00}（期望 ≥ 1e6）`);
  // TEST.md 意图值留档：|F(0,0)| / (2|a3|)（梯度取曲线上值）≈ 0.5
  numCheck('G-08 (0,0) TEST.md 意图值 |F|/(2·|a3|) ≈ 0.5（留档，非权威口径）', 'coefficients', Math.abs(implicitF(rec, 0, 0)) / (2 * Math.abs(coefValue(rec, 'a3'))), 0.5, 1e-6);
  return rec;
})();

// ============================================================
// 二、等值线距离：traceImplicitContour，视口 [-1.5,1.5]²、step = 3/128
// ============================================================
console.log('\n二、等值线距离（marching squares）:');
{
  const F = (x: number, y: number): number => implicitF(recG08, x, y);
  const segs1 = traceImplicitContour(F, -1.5, 1.5, -1.5, 1.5, 3 / 128);
  report('等值线输出线段非空', segs1.length > 0, `实得 ${segs1.length} 条线段（期望 > 0）`);
  numCheck('等值线：点 (1,0) 到最近线段距离 ≤ 0.02', 'G-08 系数 + 视口 [-1.5,1.5]²', minDistToSegments(1, 0, segs1), 0, 0.02);
  numCheck('等值线：点 (0,1) 到最近线段距离 ≤ 0.02', 'G-08 系数 + 视口 [-1.5,1.5]²', minDistToSegments(0, 1, segs1), 0, 0.02);
  // 视口边界裁剪：所有线段端点均在视口内（网格覆盖视口、端点不越界）
  let inViewport = true;
  for (const s of segs1) {
    for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]] as const) {
      if (!(x >= -1.5 - 1e-9 && x <= 1.5 + 1e-9 && y >= -1.5 - 1e-9 && y <= 1.5 + 1e-9)) inViewport = false;
    }
  }
  eqCheck('等值线：全部线段端点在视口 [-1.5,1.5]² 内', 'G-08 系数 + 视口 [-1.5,1.5]²', inViewport, true);
  report('等值线返回值冻结（数组 + 线段对象）', Object.isFrozen(segs1) && (segs1.length === 0 || Object.isFrozen(segs1[0])), 'Object.isFrozen(segments/segment)');
  // 确定性：两次追踪 JSON 逐字节一致
  const segs2 = traceImplicitContour(F, -1.5, 1.5, -1.5, 1.5, 3 / 128);
  eqCheck('等值线两次追踪 JSON.stringify 逐字节 ===', 'G-08 系数 + 视口 [-1.5,1.5]²', JSON.stringify(segs1) === JSON.stringify(segs2), true);
  // 防御分支：step 非有限 / ≤ 0 → 空数组
  eqCheck('等值线 step = 0 → 空数组', 'step = 0', traceImplicitContour(F, -1.5, 1.5, -1.5, 1.5, 0).length, 0);
  eqCheck('等值线 step = NaN → 空数组', 'step = NaN', traceImplicitContour(F, -1.5, 1.5, -1.5, 1.5, Number.NaN).length, 0);
}

// ============================================================
// 三、退化三条（C-9）：
// ② 竖直线 (1,0),(1,1),(1,2),(1,3) → F = x−1 型（|a2|,|a4|,|a5| ≈ 0）→ 'degenerate'
// ③ 水平线 (0,0),(1,0),(2,0),(3,0) → F = y 型（|a4|,|a5| ≈ 0、|a2| > ε）→ 'degenerate'
//    （任务原定对角线数据 (0,0),(1,1),(2,2),(3,3) 实测不触发：n=4 时 M 秩 ≤3 → 零空间维 ≥3，
//    SVD 最小奇异方向由 Jacobi 在零空间内的基选取决定，实测返回 a4≈0.69 的混合向量 → 不触发③。
//    水平线数据实测稳定返回纯 (0,0,1,0,0,0) 方向。偏离已挂账，见文件头注释 1。）
// ① null/‖a‖<1e-12 路径：有限输入下 smallestSingularVector 恒返回 ‖a‖=1 的归一化向量，
//    不可自然触发；唯一真实触发路径是非有限分量点集（防御口径，绕过 preprocess 直接调 solver）。
// ============================================================
console.log('\n三、退化三条（C-9）:');
{
  // ② F 不含 y
  const vPts: RawPoint[] = [real2('v1', 1, 0), real2('v2', 1, 1), real2('v3', 1, 2), real2('v4', 1, 3)];
  const pV = preprocess(vPts);
  const ctxV = buildCtx(pV);
  const recV = solveImplicit(ctxV, pV.points);
  eqCheck("退化② 竖直线 skipReason === 'degenerate'", '(1,0),(1,1),(1,2),(1,3)', fmtU(recV.skipReason), 'degenerate');
  eqCheck('退化② applicable === false', '(1,0),(1,1),(1,2),(1,3)', recV.applicable, false);
  eqCheck('退化② nrmse === null 且 confidence === null', '(1,0),(1,1),(1,2),(1,3)', `${fmtU(recV.nrmse)},${fmtU(recV.confidence)}`, 'null,null');
  eqCheck('退化② coefficients 空', '(1,0),(1,1),(1,2),(1,3)', recV.coefficients.length, 0);
  eqCheck('退化② paramCount === 5 且 order === 2', '(1,0),(1,1),(1,2),(1,3)', `${recV.paramCount},${recV.order}`, '5,2');

  // ③ F 关于 y 线性（水平线数据，偏离说明见节首注释）
  const hPts: RawPoint[] = [real2('h1', 0, 0), real2('h2', 1, 0), real2('h3', 2, 0), real2('h4', 3, 0)];
  const pH = preprocess(hPts);
  const ctxH = buildCtx(pH);
  const recH = solveImplicit(ctxH, pH.points);
  eqCheck("退化③ 水平线 skipReason === 'degenerate'", '(0,0),(1,0),(2,0),(3,0)', fmtU(recH.skipReason), 'degenerate');
  eqCheck('退化③ applicable === false', '(0,0),(1,0),(2,0),(3,0)', recH.applicable, false);
  eqCheck('退化③ nrmse === null 且 confidence === null', '(0,0),(1,0),(2,0),(3,0)', `${fmtU(recH.nrmse)},${fmtU(recH.confidence)}`, 'null,null');
  eqCheck('退化③ coefficients 空', '(0,0),(1,0),(2,0),(3,0)', recH.coefficients.length, 0);

  // ① 防御分支：非有限分量点集（smallestSingularVector 对非有限行返回 null → 'degenerate'）
  const nanPts: RawPoint[] = [1, 2, 3, 4].map((k) => ({ id: `n${k}`, kind: POINT_KIND.REAL2, x: Number.NaN, y: 0 }) as RawPoint);
  const recN = solveImplicit(ctxV, nanPts);
  eqCheck("退化① 非有限点集（null 路径）skipReason === 'degenerate'", '4 个 NaN 点', fmtU(recN.skipReason), 'degenerate');
  eqCheck('退化① 非有限点集 applicable === false', '4 个 NaN 点', recN.applicable, false);
}

// ============================================================
// 四、H-11 淘汰口径：n=8 非圆锥曲线数据 → nrmse > 5% → confidence=null → residual-over-threshold
// 任务建议 y=e^x 实测 nrmse=0.000285 ≤ 5%（几何距离除以大梯度后圆锥曲线意外贴合），按任务预案
// 换 y=sin(x)（x=0..7，8 点）：圆锥曲线（二次曲线，无振荡能力）几何残差实测 nrmse ≈ 0.0975 > 5%。
// ============================================================
console.log('\n四、H-11 淘汰口径（y = sin(x), x = 0..7）:');
{
  const h11: RawPoint[] = [];
  for (let k = 0; k < 8; k++) h11.push(real2(`h11${k}`, k, Math.sin(k)));
  const pH11 = preprocess(h11);
  const ctxH11 = buildCtx(pH11);
  eqCheck('H-11 scale = max(scaleX=7, scaleY=1) = 7', 'y=sin(x) 8 点', ctxH11.scale, 7);
  const rec = solveImplicit(ctxH11, pH11.points);
  eqCheck('H-11 applicable === true（淘汰口径：仍 applicable，挂 skipReason）', 'y=sin(x) 8 点', rec.applicable, true);
  report('H-11 nrmse 非 null 且 > 0.05（failNrmse，写死）', rec.nrmse !== null && rec.nrmse > 0.05, `实得 nrmse = ${rec.nrmse}（期望 > 0.05）`);
  eqCheck('H-11 confidence === null', 'y=sin(x) 8 点', fmtU(rec.confidence), 'null');
  eqCheck("H-11 skipReason === 'residual-over-threshold'", 'y=sin(x) 8 点', fmtU(rec.skipReason), 'residual-over-threshold');
  eqCheck('H-11 redundant === false（n=8 ≥ 6）', 'y=sin(x) 8 点', rec.redundant, false);
  report('H-11 maxResidual 非 null', rec.maxResidual !== null, `实得 maxResidual = ${rec.maxResidual}`);
  report('H-11 expression 非 null 且以 " = 0" 结尾', (rec.expression ?? '').endsWith(' = 0'), `实得 expression = ${rec.expression}`);
  eqCheck('H-11 domain 四字段全 null', 'y=sin(x) 8 点', `${fmtU(rec.domain?.xMin)},${fmtU(rec.domain?.xMax)},${fmtU(rec.domain?.yMin)},${fmtU(rec.domain?.yMax)}`, 'null,null,null,null');
}

// ============================================================
// 五、点数边界（最低点数 4，需求 7.2）
// ============================================================
console.log('\n五、点数边界（n=1 / n=3 / n=4 / n=5）:');
{
  // n = 1（solveImplicit 单条记录签名，无「条数」语义）
  const p1 = preprocess([real2('q1', 3, 7)]);
  const r1 = solveImplicit(buildCtx(p1), p1.points);
  eqCheck("n=1 skipReason === 'points-insufficient'", '[(3,7)]', fmtU(r1.skipReason), 'points-insufficient');
  eqCheck('n=1 applicable === false 且 paramCount === 5', '[(3,7)]', `${r1.applicable},${r1.paramCount}`, 'false,5');
  eqCheck('n=1 nrmse === null 且 coefficients 空', '[(3,7)]', `${fmtU(r1.nrmse)},${r1.coefficients.length}`, 'null,0');

  // n = 3
  const p3 = preprocess([real2('q1', 0, 1), real2('q2', 1, 2), real2('q3', 2, 5)]);
  const r3 = solveImplicit(buildCtx(p3), p3.points);
  eqCheck("n=3 skipReason === 'points-insufficient'", '(0,1),(1,2),(2,5)', fmtU(r3.skipReason), 'points-insufficient');
  eqCheck('n=3 applicable === false 且 nrmse === null', '(0,1),(1,2),(2,5)', `${r3.applicable},${fmtU(r3.nrmse)}`, 'false,null');
  eqCheck('n=3 expression === null 且 domain === null', '(0,1),(1,2),(2,5)', `${fmtU(r3.expression)},${fmtU(r3.domain)}`, 'null,null');

  // n = 4：M 为 4×6 秩 ≤4 → 零空间维 ≥2 → 零残差精确解（不断言系数唯一性——SVD 方向在零空间内不唯一）
  const p4 = preprocess([real2('c1', 1, 0), real2('c2', 0, 1), real2('c3', -1, 0), real2('c4', 0, -1)]);
  const c4 = solveImplicit(buildCtx(p4), p4.points);
  eqCheck('n=4 applicable === true 且 skipReason === null', '(±1,0),(0,±1)', `${c4.applicable},${fmtU(c4.skipReason)}`, 'true,null');
  eqCheck('n=4 nrmse === 0（零空间维 ≥2，零残差精确解）', '(±1,0),(0,±1)', c4.nrmse, 0);
  eqCheck("n=4 confidence === 'exact'", '(±1,0),(0,±1)', c4.confidence, 'exact');

  // n = 5：零空间维 ≥1 → 精确插值；redundant = 5 < 5+1 → true；notes 双提示
  const s5 = 0.7071067811865476;
  const p5 = preprocess([
    real2('c1', 1, 0),
    real2('c2', 0, 1),
    real2('c3', -1, 0),
    real2('c4', 0, -1),
    real2('c5', s5, s5),
  ]);
  const c5 = solveImplicit(buildCtx(p5), p5.points);
  eqCheck('n=5 applicable === true 且 skipReason === null', '圆 4 点 + (√½,√½)', `${c5.applicable},${fmtU(c5.skipReason)}`, 'true,null');
  eqCheck('n=5 nrmse === 0（5×6 零空间维 ≥1，零残差精确解）', '圆 4 点 + (√½,√½)', c5.nrmse, 0);
  eqCheck("n=5 confidence === 'exact'", '圆 4 点 + (√½,√½)', c5.confidence, 'exact');
  eqCheck('n=5 redundant === true（5 < 5 + redundancyMin=1）', '圆 4 点 + (√½,√½)', c5.redundant, true);
  eqCheck('n=5 notes 含「点数等于参数数，结果为插值，外推不可靠」（n=5=paramCount）', '圆 4 点 + (√½,√½)', c5.notes.includes('点数等于参数数，结果为插值，外推不可靠'), true);
  eqCheck('n=5 notes 含「插值解，自由度为 0」', '圆 4 点 + (√½,√½)', c5.notes.includes('插值解，自由度为 0'), true);
}

// ============================================================
// 六、冗余动态调整（契约 C-1）：同一 n=5 点集，redundancyMin=1 → true；=0 → false；系数逐项不变
// ============================================================
console.log('\n六、冗余动态调整（redundancyMin 1 → 0）:');
{
  const s5 = 0.7071067811865476;
  const p5 = preprocess([
    real2('c1', 1, 0),
    real2('c2', 0, 1),
    real2('c3', -1, 0),
    real2('c4', 0, -1),
    real2('c5', s5, s5),
  ]);
  const rec1 = solveImplicit(buildCtx(p5, 1), p5.points);
  const rec0 = solveImplicit(buildCtx(p5, 0), p5.points);
  eqCheck('redundancyMin=1 → redundant === true', '圆 4 点 + (√½,√½)', rec1.redundant, true);
  eqCheck('redundancyMin=0 → redundant === false', '圆 4 点 + (√½,√½)', rec0.redundant, false);
  let coefSame = rec1.coefficients.length === rec0.coefficients.length;
  for (let i = 0; i < rec1.coefficients.length; i++) {
    const a = rec1.coefficients[i];
    const b = rec0.coefficients[i];
    if (a === undefined || b === undefined || a.name !== b.name || a.value !== b.value) coefSame = false;
  }
  eqCheck('两种 ctx 下 coefficients 逐项 === 不变（求解路径不读 redundancyMin）', '圆 4 点 + (√½,√½)', coefSame, true);
  eqCheck('两种 ctx 下 expression === 不变', '圆 4 点 + (√½,√½)', rec1.expression === rec0.expression, true);
}

// ============================================================
// 七、kind 与前置（契约 C-15；恰 1 条记录）
// ============================================================
console.log('\n七、kind 与前置（real3 / complex）:');
{
  const pR3 = preprocess([
    { id: 't1', kind: POINT_KIND.REAL3, x: 0, y: 0, z: 1 },
    { id: 't2', kind: POINT_KIND.REAL3, x: 1, y: 1, z: 2 },
    { id: 't3', kind: POINT_KIND.REAL3, x: 2, y: 4, z: 3 },
    { id: 't4', kind: POINT_KIND.REAL3, x: 3, y: 9, z: 4 },
  ]);
  const recR3 = solveImplicit(buildCtx(pR3), pR3.points);
  eqCheck("real3 单条记录 skipReason === 'no-third-dimension'（kind 检查先于点数）", '4 个 real3 点', fmtU(recR3.skipReason), 'no-third-dimension');
  eqCheck('real3 applicable === false 且 paramCount === 5 且 order === 2', '4 个 real3 点', `${recR3.applicable},${recR3.paramCount},${recR3.order}`, 'false,5,2');
  eqCheck('real3 coefficients 空', '4 个 real3 点', recR3.coefficients.length, 0);

  const pCx = preprocess([
    { id: 'z1', kind: POINT_KIND.COMPLEX, x: 0, y: 0, wRe: 1, wIm: 0 },
    { id: 'z2', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 0, wIm: 1 },
    { id: 'z3', kind: POINT_KIND.COMPLEX, x: 2, y: 2, wRe: 1, wIm: 1 },
    { id: 'z4', kind: POINT_KIND.COMPLEX, x: 3, y: 3, wRe: 0, wIm: 0 },
  ]);
  const recCx = solveImplicit(buildCtx(pCx), pCx.points);
  eqCheck("complex 单条记录 skipReason === 'not-complex'", '4 个 complex 点', fmtU(recCx.skipReason), 'not-complex');
  eqCheck('complex applicable === false 且 paramCount === 5', '4 个 complex 点', `${recCx.applicable},${recCx.paramCount}`, 'false,5');
  eqCheck('complex expression === null 且 domain === null', '4 个 complex 点', `${fmtU(recCx.expression)},${fmtU(recCx.domain)}`, 'null,null');
}

// ============================================================
// 八、确定性：同一输入两次求解 JSON 逐字节 ===
// ============================================================
console.log('\n八、确定性（G-08 输入两次求解）:');
{
  const pG08 = preprocess(g08Points());
  const ctxG08 = buildCtx(pG08);
  const d1 = JSON.stringify(solveImplicit(ctxG08, pG08.points));
  const d2 = JSON.stringify(solveImplicit(ctxG08, pG08.points));
  eqCheck('G-08 两次求解 JSON.stringify 逐字节 ===', '单位圆 8 点', d1 === d2, true);
  const parsed = JSON.parse(d1) as CandidateRecord;
  eqCheck('G-08 JSON 解析后 coefficients 个数仍 === 6', '单位圆 8 点', parsed.coefficients.length, 6);
  eqCheck('G-08 与「一」节记录逐字节一致（同输入同 ctx）', '单位圆 8 点', d1 === JSON.stringify(recG08), true);
}

// ============================================================
// 末行汇总（沿用 debug-fit-templates 约定）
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
