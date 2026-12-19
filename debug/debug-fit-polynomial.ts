// debug/debug-fit-polynomial.ts — T2.3 常数/一次/二次/三次求解器验收脚本
//（TEST.md §1.2/§1.3 debug 规范、§3 G-01…G-04、§4 B-01/B-02/B-03/B-07e/B-09、§6 随机自洽段）
// 无参数，用例与期望值全部内置（期望值来自 docs/TEST.md）；ε 写死在用例里；仅本脚本允许 Math.random（core 不允许）。
// 注：B-01 其余六类 / B-02 的 status·meta 层断言属 T2.10，本脚本只验多项式族四类 solver 层可观测结果。
import { FIT_CONFIDENCE, FIT_THRESHOLDS, POINT_KIND } from '../src/core/appMeta';
import { preprocess } from '../src/core/fit/preprocess';
import { solveConstant, solvePolynomial } from '../src/core/fit/polynomial';
import type { CandidateRecord, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-polynomial ===');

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

/** 数值断言（绝对容差，ε 写死在调用处） */
function numCheck(name: string, input: string, actual: number, expected: number, eps: number): void {
  const diff = Math.abs(actual - expected);
  const ok = diff <= eps;
  report(name, ok, `输入 ${input} 实得 ${actual}（期望 ${expected}，|差| = ${diff.toExponential(3)}，ε = ${eps}）`);
}

/** noUncheckedIndexedAccess 安全取元素 */
function at<T>(arr: readonly T[], i: number): T | undefined {
  return arr[i];
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

/** 构造 SolveContext：epsilon = EPSILON_SCALE × scale（契约 C-18），redundancyMin 可调（缺省 FIT_THRESHOLDS 默认值） */
function mkCtx(scale: number, redundancyMin: number = FIT_THRESHOLDS.REDUNDANCY_MIN): SolveContext {
  return {
    scale,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE * scale,
    acceptNrmse: FIT_THRESHOLDS.ACCEPT_NRMSE,
    failNrmse: FIT_THRESHOLDS.FAIL_NRMSE,
    redundancyMin,
  };
}

/** 用候选系数直接手算 ŷ（核对逻辑，不是被测逻辑）：c 或 a0..a3 */
function evalCand(cand: CandidateRecord, x: number): number {
  let y = 0;
  for (const co of cand.coefficients) {
    if (co.name === 'c') {
      y += co.value;
    } else if (co.name.startsWith('a')) {
      const j = Number(co.name.slice(1));
      if (Number.isInteger(j) && j >= 0) y += co.value * x ** j;
    }
  }
  return y;
}

/** 抽样点对照：打印 x → 实得 y（期望 y，差值）并断言 |差| ≤ ε */
function sampleCheck(tag: string, cand: CandidateRecord, x: number, expectedY: number, eps: number): void {
  const got = evalCand(cand, x);
  numCheck(`${tag} 抽样点 x=${x}`, tag, got, expectedY, eps);
}

/** H-11 淘汰口径断言：applicable=true、confidence=null、skipReason='residual-over-threshold' */
function eliminatedCheck(name: string, tag: string, cand: CandidateRecord): void {
  eqCheck(`${name} applicable（H-11：淘汰仍 applicable=true）`, tag, cand.applicable, true);
  eqCheck(`${name} confidence = null（H-11 淘汰）`, tag, cand.confidence, null);
  eqCheck(`${name} skipReason = residual-over-threshold`, tag, cand.skipReason, 'residual-over-threshold');
}

/** notes 含子串的 === 化断言（真值判断转字符串比较） */
function notesContainCheck(name: string, tag: string, cand: CandidateRecord, sub: string): void {
  const has = cand.notes.some((s) => s.includes(sub)) ? '含' : '不含';
  eqCheck(name, tag, has, '含');
}

function coefOf(cand: CandidateRecord, name: string): number {
  return cand.coefficients.find((c) => c.name === name)?.value ?? Number.NaN;
}

// ============================================================
// 一、手工用例（G-01…G-04，期望值来自 TEST.md §3）
// ============================================================
console.log('\n一、手工用例（G-01…G-04，期望值内置比对）:');

// --- G-01 常数：(1,2),(2,2),(3,2)，scale=2 ---
{
  const pts = [real2('g1a', 1, 2), real2('g1b', 2, 2), real2('g1c', 3, 2)];
  const ctx = mkCtx(2);
  const tag = 'G-01 (1,2),(2,2),(3,2) scale=2';
  const cand = solveConstant(ctx, pts);
  eqCheck('G-01 type', tag, cand.type, 'constant');
  eqCheck('G-01 order', tag, cand.order, null);
  eqCheck('G-01 paramCount', tag, cand.paramCount, 1);
  eqCheck('G-01 confidence', tag, cand.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('G-01 redundant（多项式族恒豁免）', tag, cand.redundant, false);
  eqCheck('G-01 key', tag, cand.key, 'constant');
  eqCheck('G-01 applicable', tag, cand.applicable, true);
  numCheck('G-01 nrmse', tag, cand.nrmse ?? Number.NaN, 0, 0);
  numCheck('G-01 maxResidual', tag, cand.maxResidual ?? Number.NaN, 0, 0);
  numCheck('G-01 c', tag, coefOf(cand, 'c'), 2, 2e-6);
  eqCheck('G-01 expression', tag, cand.expression, 'y = 2');
  eqCheck('G-01 domain 全 null', tag, JSON.stringify(cand.domain), '{"xMin":null,"xMax":null,"yMin":null,"yMax":null}');
  sampleCheck('G-01', cand, 0, 2, 2e-6);
  sampleCheck('G-01', cand, -5, 2, 2e-6);
  sampleCheck('G-01', cand, 100, 2, 2e-6);
}

// --- G-02 一次：(0,1),(1,3),(2,5)，scale=5（y = 2x + 1）---
{
  const pts = [real2('g2a', 0, 1), real2('g2b', 1, 3), real2('g2c', 2, 5)];
  const ctx = mkCtx(5);
  const tag = 'G-02 (0,1),(1,3),(2,5) scale=5';
  const lin = solvePolynomial(ctx, pts, 1);
  eqCheck('G-02 type', tag, lin.type, 'linear');
  eqCheck('G-02 order', tag, lin.order, 1);
  eqCheck('G-02 paramCount', tag, lin.paramCount, 2);
  eqCheck('G-02 confidence', tag, lin.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('G-02 redundant', tag, lin.redundant, false);
  eqCheck('G-02 key', tag, lin.key, 'linear:1');
  numCheck('G-02 nrmse', tag, lin.nrmse ?? Number.NaN, 0, 0);
  numCheck('G-02 r2', tag, lin.r2 ?? Number.NaN, 1, 1e-9);
  numCheck('G-02 a1', tag, coefOf(lin, 'a1'), 2, 5e-6);
  numCheck('G-02 a0', tag, coefOf(lin, 'a0'), 1, 5e-6);
  eqCheck('G-02 expression（DATA.md §8.3 规范式）', tag, lin.expression, 'y = 2*x + 1');
  sampleCheck('G-02', lin, -1, -1, 5e-6);
  sampleCheck('G-02', lin, 0.5, 2, 5e-6);
  sampleCheck('G-02', lin, 10, 21, 5e-6);
  // 附带：常数候选被淘汰（nrmse ≈ 0.4，TEST.md §3；精确值 0.3266 = sqrt(8/3)/5，文档取 ≈ 口径，容差 0.1）
  const cst = solveConstant(ctx, pts);
  eliminatedCheck('G-02 附带 常数候选', tag, cst);
  numCheck('G-02 附带 常数候选 nrmse ≈ 0.4（容差 0.1）', tag, cst.nrmse ?? Number.NaN, 0.4, 0.1);
}

// --- G-03 二次：(-1,1),(0,0),(1,1),(2,4)，scale=4（y = x²）---
{
  const pts = [real2('g3a', -1, 1), real2('g3b', 0, 0), real2('g3c', 1, 1), real2('g3d', 2, 4)];
  const ctx = mkCtx(4);
  const tag = 'G-03 (-1,1),(0,0),(1,1),(2,4) scale=4';
  const quad = solvePolynomial(ctx, pts, 2);
  eqCheck('G-03 type', tag, quad.type, 'quadratic');
  eqCheck('G-03 order', tag, quad.order, 2);
  eqCheck('G-03 paramCount', tag, quad.paramCount, 3);
  eqCheck('G-03 confidence', tag, quad.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('G-03 key', tag, quad.key, 'quadratic:2');
  numCheck('G-03 a2', tag, coefOf(quad, 'a2'), 1, 4e-6);
  numCheck('G-03 a1', tag, coefOf(quad, 'a1'), 0, 4e-6);
  numCheck('G-03 a0', tag, coefOf(quad, 'a0'), 0, 4e-6);
  eqCheck('G-03 expression', tag, quad.expression, 'y = 1*x^2 + 0*x + 0');
  sampleCheck('G-03', quad, -2, 4, 4e-6);
  sampleCheck('G-03', quad, 0.5, 0.25, 4e-6);
  sampleCheck('G-03', quad, 3, 9, 4e-6);
  // 附带：一次 nrmse ≈ 0.25 淘汰；常数 nrmse ≈ 0.375 淘汰（H-11 口径）
  const lin = solvePolynomial(ctx, pts, 1);
  eliminatedCheck('G-03 附带 一次候选', tag, lin);
  numCheck('G-03 附带 一次候选 nrmse ≈ 0.25', tag, lin.nrmse ?? Number.NaN, 0.25, 1e-9);
  const cst = solveConstant(ctx, pts);
  eliminatedCheck('G-03 附带 常数候选', tag, cst);
  numCheck('G-03 附带 常数候选 nrmse ≈ 0.375', tag, cst.nrmse ?? Number.NaN, 0.375, 1e-9);
}

// --- G-04 三次：(-2,-6),(-1,0),(0,0),(1,0),(2,6)，scale=6（y = x³ − x）---
{
  const pts = [real2('g4a', -2, -6), real2('g4b', -1, 0), real2('g4c', 0, 0), real2('g4d', 1, 0), real2('g4e', 2, 6)];
  const ctx = mkCtx(6);
  const tag = 'G-04 (-2,-6),(-1,0),(0,0),(1,0),(2,6) scale=6';
  const cub = solvePolynomial(ctx, pts, 3);
  eqCheck('G-04 type', tag, cub.type, 'cubic');
  eqCheck('G-04 order', tag, cub.order, 3);
  eqCheck('G-04 paramCount', tag, cub.paramCount, 4);
  eqCheck('G-04 confidence', tag, cub.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('G-04 redundant（多项式恒豁免，契约 C-1）', tag, cub.redundant, false);
  eqCheck('G-04 key', tag, cub.key, 'cubic:3');
  numCheck('G-04 a3', tag, coefOf(cub, 'a3'), 1, 6e-6);
  numCheck('G-04 a2', tag, coefOf(cub, 'a2'), 0, 6e-6);
  numCheck('G-04 a1', tag, coefOf(cub, 'a1'), -1, 6e-6);
  numCheck('G-04 a0', tag, coefOf(cub, 'a0'), 0, 6e-6);
  eqCheck('G-04 expression（DATA.md §8.3 示例）', tag, cub.expression, 'y = 1*x^3 + 0*x^2 - 1*x + 0');
  sampleCheck('G-04', cub, -0.5, 0.375, 6e-6);
  sampleCheck('G-04', cub, 1.5, 1.875, 6e-6);
  sampleCheck('G-04', cub, 3, 24, 6e-6);
  // 附带：二次/一次 nrmse ≈ 0.2829、常数 nrmse ≈ 0.6325，全部淘汰（H-11 口径；文档为 4 位舍入值，容差 1e-3）
  const quad = solvePolynomial(ctx, pts, 2);
  eliminatedCheck('G-04 附带 二次候选', tag, quad);
  numCheck('G-04 附带 二次候选 nrmse ≈ 0.2829', tag, quad.nrmse ?? Number.NaN, 0.2829, 1e-3);
  const lin = solvePolynomial(ctx, pts, 1);
  eliminatedCheck('G-04 附带 一次候选', tag, lin);
  numCheck('G-04 附带 一次候选 nrmse ≈ 0.2829', tag, lin.nrmse ?? Number.NaN, 0.2829, 1e-3);
  const cst = solveConstant(ctx, pts);
  eliminatedCheck('G-04 附带 常数候选', tag, cst);
  numCheck('G-04 附带 常数候选 nrmse ≈ 0.6325', tag, cst.nrmse ?? Number.NaN, 0.6325, 1e-3);
}

// ============================================================
// 二、边界与退化（B-01 / B-02 / B-03 / B-07e / B-09，TEST.md §4）
// ============================================================
console.log('\n二、边界与退化（B-01/B-02/B-03/B-07e/B-09）:');

// --- B-01 单点 (3,7)：scale = scaleY = 7 ---
{
  const pts = [real2('b1', 3, 7)];
  const ctx = mkCtx(7);
  const tag = 'B-01 单点 (3,7) scale=7';
  const cst = solveConstant(ctx, pts);
  eqCheck('B-01 常数 applicable', tag, cst.applicable, true);
  eqCheck('B-01 常数 confidence', tag, cst.confidence, FIT_CONFIDENCE.EXACT);
  numCheck('B-01 c = 7', tag, coefOf(cst, 'c'), 7, 7e-6);
  for (const order of [1, 2, 3] as const) {
    const cand = solvePolynomial(ctx, pts, order);
    eqCheck(`B-01 order=${order} applicable`, tag, cand.applicable, false);
    eqCheck(`B-01 order=${order} skipReason`, tag, cand.skipReason, 'points-insufficient');
  }
  console.log('    注：B-01 其余六类（初等复合/反函数/隐函数/傅里叶/多元/复变）断言归 T2.10。');
}

// --- B-02 两点 x 相同 (1,2),(1,3)：scale = scaleY = 3 ---
{
  const pts = [real2('b2a', 1, 2), real2('b2b', 1, 3)];
  const ctx = mkCtx(3);
  const tag = 'B-02 (1,2),(1,3) scale=3';
  const lin = solvePolynomial(ctx, pts, 1);
  eqCheck('B-02 一次 applicable', tag, lin.applicable, false);
  eqCheck('B-02 一次 skipReason', tag, lin.skipReason, 'x-range-zero');
  const cst = solveConstant(ctx, pts);
  eliminatedCheck('B-02 常数候选', tag, cst);
  numCheck('B-02 常数候选 nrmse ≈ 0.166667', tag, cst.nrmse ?? Number.NaN, 1 / 6, 1e-9);
  console.log('    注：B-02 的 status/meta 层断言（status=\'failed\'、best.type=\'constant\'）属 T2.10。');
}

// --- B-03 重复点 (1,2),(1,2),(2,4)：先 preprocess 去重再解 ---
{
  const dupPts = [real2('p1', 1, 2), real2('p2', 1, 2), real2('p3', 2, 4)];
  const pre = preprocess(dupPts);
  const tag = 'B-03 (1,2),(1,2),(2,4) 经 preprocess';
  eqCheck('B-03 duplicates 长度', tag, pre.duplicates.length, 1);
  eqCheck('B-03 去重后 n', tag, pre.n, 2);
  // 去重后 (1,2),(2,4)：scaleY = max(1,4) = 4；n = 2 = paramCount → 插值 notes
  const lin = solvePolynomial(mkCtx(4), pre.points, 1);
  eqCheck('B-03 一次 confidence（solver 不去重，用去重后点集）', tag, lin.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('B-03 一次 redundant === false（多项式豁免，契约 C-1）', tag, lin.redundant, false);
  eqCheck('B-03 n === paramCount === 2', tag, `${pre.n}/${lin.paramCount}`, '2/2');
  notesContainCheck('B-03 notes 含插值提示', tag, lin, '点数等于参数数，结果为插值，外推不可靠');
  const cst = solveConstant(mkCtx(4), pre.points);
  eliminatedCheck('B-03 常数候选', tag, cst);
  numCheck('B-03 常数候选 nrmse ≈ 0.25', tag, cst.nrmse ?? Number.NaN, 0.25, 1e-9);
}

// --- B-07e 多项式豁免（契约 C-1）：三组点 × redundancyMin 0/1/3，redundant 恒 false ---
{
  const groups: { name: string; pts: RawPoint[]; order: 1 | 2 | 3; scale: number }[] = [
    { name: '2点一次', pts: [real2('e1', 0, 1), real2('e2', 1, 3)], order: 1, scale: 3 },
    { name: '3点二次', pts: [real2('e1', 0, 0), real2('e2', 1, 1), real2('e3', 2, 4)], order: 2, scale: 4 },
    { name: '4点三次', pts: [real2('e1', 0, 0), real2('e2', 1, 1), real2('e3', 2, 8), real2('e4', 3, 27)], order: 3, scale: 27 },
  ];
  for (const g of groups) {
    for (const rmin of [0, 1, 3]) {
      const cand = solvePolynomial(mkCtx(g.scale, rmin), g.pts, g.order);
      eqCheck(`B-07e ${g.name} redundancyMin=${rmin} redundant`, `${g.name} rmin=${rmin}`, cand.redundant, false);
      eqCheck(`B-07e ${g.name} redundancyMin=${rmin} confidence`, `${g.name} rmin=${rmin}`, cand.confidence, FIT_CONFIDENCE.EXACT);
    }
  }
}

// --- B-09 点数不足逐类（最低点数：一次 2、二次 3、三次 4），并与可解组对照 ---
{
  const p1 = [real2('b9a', 3, 7)];
  const p2 = [real2('b9a', 0, 1), real2('b9b', 1, 3)];
  const p3 = [real2('b9a', 0, 1), real2('b9b', 1, 3), real2('b9c', 2, 5)];
  const tag1 = 'B-09 n=1 [(3,7)]';
  for (const order of [1, 2, 3] as const) {
    const cand = solvePolynomial(mkCtx(7), p1, order);
    eqCheck(`B-09 n=1 order=${order} skipReason`, tag1, cand.skipReason, 'points-insufficient');
  }
  const tag2 = 'B-09 n=2 [(0,1),(1,3)]';
  for (const order of [2, 3] as const) {
    const cand = solvePolynomial(mkCtx(3), p2, order);
    eqCheck(`B-09 n=2 order=${order} skipReason`, tag2, cand.skipReason, 'points-insufficient');
  }
  // 对照：n=2 一次可解
  const lin2 = solvePolynomial(mkCtx(3), p2, 1);
  eqCheck('B-09 对照 n=2 一次 confidence', tag2, lin2.confidence, FIT_CONFIDENCE.EXACT);
  const tag3 = 'B-09 n=3 [(0,1),(1,3),(2,5)]';
  const cub3 = solvePolynomial(mkCtx(5), p3, 3);
  eqCheck('B-09 n=3 order=3 skipReason', tag3, cub3.skipReason, 'points-insufficient');
  // 对照：n=3 二次可解（数据本身为一次 y=2x+1，二次解 a2=0 仍精确）
  const quad3 = solvePolynomial(mkCtx(5), p3, 2);
  eqCheck('B-09 对照 n=3 二次 confidence', tag3, quad3.confidence, FIT_CONFIDENCE.EXACT);
}

// ============================================================
// 三、异常防御段（solver 不抛错：n=0 空数组、含 NaN 分量的点，不经 preprocess 直接喂）
// ============================================================
console.log('\n三、异常防御段（solver 不抛错）:');
{
  const ctxDef = mkCtx(1);
  // n=0 空数组：四类全部 points-insufficient
  {
    const empty: RawPoint[] = [];
    const cases: [string, () => CandidateRecord][] = [
      ['constant', () => solveConstant(ctxDef, empty)],
      ['linear', () => solvePolynomial(ctxDef, empty, 1)],
      ['quadratic', () => solvePolynomial(ctxDef, empty, 2)],
      ['cubic', () => solvePolynomial(ctxDef, empty, 3)],
    ];
    for (const [name, fn] of cases) {
      let ok = false;
      let detail = '';
      try {
        const r = fn();
        ok = r.applicable === false && r.skipReason === 'points-insufficient';
        detail = `实得 applicable=${String(r.applicable)}, skipReason=${String(r.skipReason)}（期望 false/points-insufficient）`;
      } catch (e) {
        ok = false;
        detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
      }
      report(`异常防御 n=0 ${name}`, ok, detail);
    }
  }
  // 含 NaN 分量的点：断言不抛错且返回 applicable=false 或正常候选
  {
    const nanPts = [real2('n1', Number.NaN, 1), real2('n2', 2, Number.NaN), real2('n3', 3, 6)];
    const cases: [string, () => CandidateRecord][] = [
      ['constant', () => solveConstant(ctxDef, nanPts)],
      ['linear', () => solvePolynomial(ctxDef, nanPts, 1)],
      ['quadratic', () => solvePolynomial(ctxDef, nanPts, 2)],
      ['cubic', () => solvePolynomial(ctxDef, nanPts, 3)],
    ];
    for (const [name, fn] of cases) {
      let ok = false;
      let detail = '';
      try {
        const r = fn();
        if (r.applicable === false) {
          ok = r.skipReason !== null;
          detail = `实得 applicable=false, skipReason=${String(r.skipReason)}（不抛错，合法拒解）`;
        } else {
          ok = r.key.length > 0;
          detail = `实得正常候选 key=${r.key}, confidence=${String(r.confidence)}（不抛错）`;
        }
      } catch (e) {
        ok = false;
        detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
      }
      report(`异常防御 含NaN点 ${name}`, ok, detail);
    }
  }
}

// ============================================================
// 四、随机自洽 500 次（TEST.md §6：已知系数生成点集 → 拟合回原系数（差 ≤ ε）且 nrmse ≤ 0.01）
// ============================================================
console.log('\n四、随机自洽（500 组随机多项式点集）:');
{
  const N = 500;
  let passed = 0;
  let sampleLine = '';
  const evalAx = (coeffs: readonly number[], x: number): number => {
    let y = 0;
    let pow = 1;
    for (let j = 0; j < coeffs.length; j++) {
      y += (at(coeffs, j) ?? 0) * pow;
      pow *= x;
    }
    return y;
  };
  for (let i = 0; i < N; i++) {
    const order = (1 + Math.floor(Math.random() * 3)) as 1 | 2 | 3;
    const trueCoef: number[] = [];
    for (let j = 0; j <= order; j++) trueCoef.push(Math.random() * 10 - 5); // a0..a_order ∈ [-5,5)
    const nPts = order + 1 + Math.floor(Math.random() * 3); // order+1 .. order+3 个点
    const xs: number[] = [];
    const seen = new Set<string>();
    while (xs.length < nPts) {
      const x = Math.round((Math.random() * 20 - 10) * 1e4) / 1e4; // [-10,10]，4 位小数，去重保 xRange>0
      const k = String(x);
      if (!seen.has(k)) {
        seen.add(k);
        xs.push(x);
      }
    }
    const pts = xs.map((x, j) => real2(`r${j}`, x, evalAx(trueCoef, x)));
    let maxY = 0;
    for (const p of pts) maxY = Math.max(maxY, Math.abs(p.y));
    const scale = Math.max(1, maxY); // 等价 scaleFor('linear'|'quadratic'|'cubic', p) = scaleY
    const ctx = mkCtx(scale);
    const cand = solvePolynomial(ctx, pts, order);
    let ok = cand.applicable && cand.nrmse !== null && cand.nrmse <= FIT_THRESHOLDS.ACCEPT_NRMSE;
    if (ok) {
      for (let j = 0; j <= order; j++) {
        const got = cand.coefficients.find((c) => c.name === `a${j}`)?.value;
        const tc = at(trueCoef, j) ?? 0;
        if (got === undefined || Math.abs(got - tc) > ctx.epsilon) {
          ok = false;
          break;
        }
      }
    }
    if (ok) passed += 1;
    if (i === 0) {
      const gotCoef = [0, 1, 2, 3]
        .slice(0, order + 1)
        .map((j) => `a${j}=${(cand.coefficients.find((c) => c.name === `a${j}`)?.value ?? Number.NaN).toPrecision(6)}`)
        .join(', ');
      sampleLine = `样例输入：order=${order}，真系数=[${trueCoef.map((v) => v.toPrecision(4)).join(', ')}]，点数=${nPts}，点=[${pts
        .map((p) => `(${p.x},${p.y})`)
        .join(' ')}] → 实得系数=[${gotCoef}]，nrmse=${cand.nrmse ?? 'null'}，confidence=${String(cand.confidence)}`;
    }
  }
  report('随机 500 组：拟合回原系数（差 ≤ ε）且 nrmse ≤ 0.01', passed === N, `${passed}/${N} 通过`);
  console.log(`  ${sampleLine}`);
}

// ============================================================
// 五、参数说明 + 末行汇总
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
