// debug/debug-fit-fourier.ts — T2.5 傅里叶求解器验收脚本
//（TEST.md §1.2/§1.3 debug 规范、§3 G-06、§4 B-09/B-10/B-12）
// 无参数，用例与期望值全部内置（期望值来自 docs/TEST.md 与任务口径）；ε 写死在用例里。
// 注：候选取值规则（首个 nrmse ≤ ACCEPT_NRMSE 的最小 K 等）属 T2.10 fitPoints 主流程，本脚本只验 solver 层。
import { FIT_CONFIDENCE, FIT_THRESHOLDS, POINT_KIND } from '../src/core/appMeta';
import { solveFourier } from '../src/core/fit/fourier';
import type { CandidateRecord, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-fourier ===');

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

function coefOf(cand: CandidateRecord, name: string): number {
  return cand.coefficients.find((c) => c.name === name)?.value ?? Number.NaN;
}

/** notes 含子串的 === 化断言（真值判断转字符串比较） */
function notesContainCheck(name: string, tag: string, cand: CandidateRecord, sub: string): void {
  const has = cand.notes.some((s) => s.includes(sub)) ? '含' : '不含';
  eqCheck(name, tag, has, '含');
}

/** H-11 淘汰口径断言：applicable=true、confidence=null、skipReason='residual-over-threshold' */
function eliminatedCheck(name: string, tag: string, cand: CandidateRecord): void {
  eqCheck(`${name} applicable（H-11：淘汰仍 applicable=true）`, tag, cand.applicable, true);
  eqCheck(`${name} confidence = null（H-11 淘汰）`, tag, cand.confidence, null);
  eqCheck(`${name} skipReason = residual-over-threshold`, tag, cand.skipReason, 'residual-over-threshold');
}

/**
 * 用候选系数 + domain 推出的 w、a 手算 ŷ（核对逻辑，不是被测逻辑；与契约 C-16「渲染用系数直接求值」同口径）：
 * ŷ = a0 + Σ_{k=1..K} (c_k·cos(k·w·(x−a)) + s_k·sin(k·w·(x−a)))，w = 2π/(domain.xMax − domain.xMin)。
 */
function evalFourier(cand: CandidateRecord, x: number): number {
  const a = cand.domain?.xMin ?? 0;
  const b = cand.domain?.xMax ?? 1;
  const w = (2 * Math.PI) / (b - a);
  let y = coefOf(cand, 'a0');
  const K = cand.terms ?? 0;
  for (let k = 1; k <= K; k++) {
    const t = k * w * (x - a);
    y += coefOf(cand, `c${k}`) * Math.cos(t) + coefOf(cand, `s${k}`) * Math.sin(t);
  }
  return y;
}

/** 抽样点对照：打印 x → 实得 y（期望 y，差值）并断言 |差| ≤ ε */
function sampleCheck(tag: string, cand: CandidateRecord, x: number, expectedY: number, eps: number): void {
  const got = evalFourier(cand, x);
  const diff = Math.abs(got - expectedY);
  report(`${tag} 抽样点 x=${x}`, diff <= eps, `→ 实得 ${got}（期望 ${expectedY}，差值 ${diff.toExponential(3)}，ε = ${eps}）`);
}

const PI = Math.PI;

// ============================================================
// 一、手工用例（G-06 双谐波，期望值来自 TEST.md §3）
// ============================================================
console.log('\n一、G-06 傅里叶（双谐波）:');
{
  // x_k = k·π/6（k=0..12，13 点），y_k = sin(x_k) + 0.5·sin(3·x_k)
  const pts: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    const x = (k * PI) / 6;
    pts.push(real2(`g6-${k}`, x, Math.sin(x) + 0.5 * Math.sin(3 * x)));
  }
  // ctx = { scale: 1.5, epsilon: 1.5e-6, acceptNrmse: 0.01, failNrmse: 0.05, redundancyMin: 1 }
  const ctx = mkCtx(1.5);
  const tag = 'G-06 13 点 sin(x)+0.5·sin(3x) scale=1.5';
  const cands = solveFourier(ctx, pts, null);

  // Kmax = min(8, floor((13−1−1)/2)) = 5 → K=1..5 共 5 条候选，K 升序
  eqCheck('G-06 候选数（Kmax = min(8, floor((13−1−1)/2)) = 5）', tag, cands.length, 5);
  for (let i = 0; i < cands.length; i++) {
    const c = at(cands, i);
    if (!c) continue;
    eqCheck(`G-06 候选[${i}] key（fourier:${'{K}'} 约定，K 升序）`, tag, c.key, `fourier:${i + 1}`);
    eqCheck(`G-06 候选[${i}] terms`, tag, c.terms, i + 1);
    eqCheck(`G-06 候选[${i}] paramCount = 2K+1`, tag, c.paramCount, 2 * (i + 1) + 1);
    eqCheck(`G-06 候选[${i}] type/order/template`, tag, `${c.type}/${String(c.order)}/${String(c.template)}`, 'fourier/null/null');
    eqCheck(`G-06 候选[${i}] applicable`, tag, c.applicable, true);
    eqCheck(`G-06 候选[${i}] redundant（13 ≥ 2K+2，契约 C-4）`, tag, c.redundant, false);
    eqCheck(`G-06 候选[${i}] scale（契约 C-18）`, tag, c.scale, 1.5);
    eqCheck(`G-06 候选[${i}] epsilon（契约 C-18）`, tag, c.epsilon, 1.5e-6);
  }

  // --- K=3 胜者：terms=3，paramCount=7，confidence='exact'，nrmse=0，系数对照真值 ---
  const k3 = at(cands, 2);
  if (k3) {
    eqCheck('G-06 K=3 key', tag, k3.key, 'fourier:3');
    eqCheck('G-06 K=3 terms', tag, k3.terms, 3);
    eqCheck('G-06 K=3 paramCount', tag, k3.paramCount, 7);
    eqCheck('G-06 K=3 confidence', tag, k3.confidence, FIT_CONFIDENCE.EXACT);
    eqCheck('G-06 K=3 skipReason', tag, String(k3.skipReason), 'null');
    numCheck('G-06 K=3 nrmse', tag, k3.nrmse ?? Number.NaN, 0, 0);
    numCheck('G-06 K=3 maxResidual ≤ ε', tag, k3.maxResidual ?? Number.NaN, 0, 1.5e-6);
    numCheck('G-06 K=3 r2', tag, k3.r2 ?? Number.NaN, 1, 1e-9);
    eqCheck('G-06 K=3 redundant（13 ≥ 7+1）', tag, k3.redundant, false);
    // 真值：y = 0 + 1·sin(x) + 0.5·sin(3x) → s1≈1、s3≈0.5，a0 与全部 c_k ≈ 0（基 sin 对应 s_k）
    numCheck('G-06 K=3 a0 ≈ 0', tag, coefOf(k3, 'a0'), 0, 1.5e-6);
    numCheck('G-06 K=3 c1 ≈ 0', tag, coefOf(k3, 'c1'), 0, 1.5e-6);
    numCheck('G-06 K=3 s1 ≈ 1（sin 分量）', tag, coefOf(k3, 's1'), 1, 1.5e-6);
    numCheck('G-06 K=3 c2 ≈ 0', tag, coefOf(k3, 'c2'), 0, 1.5e-6);
    numCheck('G-06 K=3 s2 ≈ 0', tag, coefOf(k3, 's2'), 0, 1.5e-6);
    numCheck('G-06 K=3 c3 ≈ 0', tag, coefOf(k3, 'c3'), 0, 1.5e-6);
    numCheck('G-06 K=3 s3 ≈ 0.5', tag, coefOf(k3, 's3'), 0.5, 1.5e-6);
    eqCheck(
      'G-06 K=3 expression（DATA.md §8.3 规范式：每项都写，w 保留字面 w，a 写数值）',
      tag,
      k3.expression,
      'y = 0 + 0*cos(1*w*(x - 0)) + 1*sin(1*w*(x - 0)) + 0*cos(2*w*(x - 0)) + 0*sin(2*w*(x - 0)) + 0*cos(3*w*(x - 0)) + 0.5*sin(3*w*(x - 0))',
    );
    // domain = { xMin: 0, xMax: 2π, yMin: null, yMax: null }
    numCheck('G-06 K=3 domain.xMin = 0', tag, k3.domain?.xMin ?? Number.NaN, 0, 1.5e-6);
    numCheck('G-06 K=3 domain.xMax = 2π', tag, k3.domain?.xMax ?? Number.NaN, 6.283185307179586, 1.5e-6);
    eqCheck('G-06 K=3 domain.yMin/yMax = null', tag, `${String(k3.domain?.yMin)}/${String(k3.domain?.yMax)}`, 'null/null');
    eqCheck('G-06 K=3 notes[0]（局部拟合，a、b 写数值）', tag, k3.notes[0], '局部拟合，仅在 x ∈ [0, 6.28319] 内有效');
    // 抽样点（K=3 胜者，用系数手算 ŷ 对照真值 sin(x)+0.5·sin(3x)）
    sampleCheck('G-06 K=3', k3, PI / 12, 0.6123724356957945, 1.5e-6);
    sampleCheck('G-06 K=3', k3, PI / 4, 1.0606601717798214, 1.5e-6);
    sampleCheck('G-06 K=3', k3, (5 * PI) / 12, 0.6123724356957945, 1.5e-6);
  }

  // --- K=1、K=2：残差落在 3 次谐波上，nrmse = sqrt(1.5/13)/1.5 ≈ 0.226455 > 0.05 → H-11 淘汰 ---
  for (const k of [1, 2] as const) {
    const c = at(cands, k - 1);
    if (!c) continue;
    eliminatedCheck(`G-06 K=${k}`, tag, c);
    // 解析值：残差恰为 0.5·sin(3x)（该离散网格上 3 次谐波与前 K 阶基正交）
    numCheck(`G-06 K=${k} nrmse（解析值）`, tag, c.nrmse ?? Number.NaN, 0.22645540682749053, 1e-9);
    console.log(`    打印：K=${k} nrmse = ${String(c.nrmse)}（> failNrmse 0.05 → H-11 淘汰，供肉眼）`);
  }

  // --- K=4、K=5：也产出（paramCount 更大），数据可被 K=3 精确表示 → 仍 exact，多余系数 ≈ 0 ---
  const k4 = at(cands, 3);
  if (k4) {
    eqCheck('G-06 K=4 paramCount', tag, k4.paramCount, 9);
    eqCheck('G-06 K=4 confidence', tag, k4.confidence, FIT_CONFIDENCE.EXACT);
    eqCheck('G-06 K=4 skipReason', tag, String(k4.skipReason), 'null');
    numCheck('G-06 K=4 s1 ≈ 1', tag, coefOf(k4, 's1'), 1, 1.5e-6);
    numCheck('G-06 K=4 s3 ≈ 0.5', tag, coefOf(k4, 's3'), 0.5, 1.5e-6);
    numCheck('G-06 K=4 c4 ≈ 0', tag, coefOf(k4, 'c4'), 0, 1.5e-6);
    numCheck('G-06 K=4 s4 ≈ 0', tag, coefOf(k4, 's4'), 0, 1.5e-6);
  }
  const k5 = at(cands, 4);
  if (k5) {
    eqCheck('G-06 K=5 paramCount', tag, k5.paramCount, 11);
    eqCheck('G-06 K=5 confidence', tag, k5.confidence, FIT_CONFIDENCE.EXACT);
    eqCheck('G-06 K=5 skipReason', tag, String(k5.skipReason), 'null');
    numCheck('G-06 K=5 c5 ≈ 0', tag, coefOf(k5, 'c5'), 0, 1.5e-6);
    numCheck('G-06 K=5 s5 ≈ 0', tag, coefOf(k5, 's5'), 0, 1.5e-6);
  }

  // 全候选一览（供肉眼）
  console.log('    候选表：');
  for (const c of cands) {
    console.log(
      `      ${c.key}: terms=${String(c.terms)} paramCount=${c.paramCount} nrmse=${String(c.nrmse)} confidence=${String(c.confidence)} redundant=${String(c.redundant)} skipReason=${String(c.skipReason)}`,
    );
  }
}

// ============================================================
// 二、边界与退化（B-10 / B-12 / B-09，TEST.md §4）
// ============================================================
console.log('\n二、边界与退化（B-10/B-12/B-09）:');

// 5 点集（x=0..4）：y = cos(π·x/2) = cos(1·w·(x−0))，w = 2π/(4−0) = π/2 —— K=1 基可精确表示，
// 同时保证 B-12 锁定 K=2 时 y(a) 与 y(b) 相容；scaleY = max(1, 1) = 1
const b10pts: RawPoint[] = [
  real2('b10-0', 0, 1),
  real2('b10-1', 1, 0),
  real2('b10-2', 2, -1),
  real2('b10-3', 3, 0),
  real2('b10-4', 4, 1),
];

// --- B-10 K 上限（写死 n=5）：redundancyMin=1 → Kmax = min(8, floor((5−1−1)/2)) = 1 ---
{
  const ctx = mkCtx(1);
  const tag = 'B-10 n=5 redundancyMin=1';
  const cands = solveFourier(ctx, b10pts, null);
  eqCheck('B-10 候选数（Kmax = min(8, floor(3/2)) = 1）', tag, cands.length, 1);
  const c1 = at(cands, 0);
  if (c1) {
    eqCheck('B-10 key', tag, c1.key, 'fourier:1');
    eqCheck('B-10 terms', tag, c1.terms, 1);
    eqCheck('B-10 paramCount', tag, c1.paramCount, 3);
    eqCheck('B-10 applicable', tag, c1.applicable, true);
    eqCheck('B-10 confidence（y=cos(πx/2) 可被 K=1 基精确表示）', tag, c1.confidence, FIT_CONFIDENCE.EXACT);
    numCheck('B-10 nrmse', tag, c1.nrmse ?? Number.NaN, 0, 0);
    eqCheck('B-10 redundant（5 ≥ 3+1）', tag, c1.redundant, false);
    numCheck('B-10 a0 ≈ 0', tag, coefOf(c1, 'a0'), 0, 1e-6);
    numCheck('B-10 c1 ≈ 1', tag, coefOf(c1, 'c1'), 1, 1e-6);
    numCheck('B-10 s1 ≈ 0', tag, coefOf(c1, 's1'), 0, 1e-6);
    eqCheck('B-10 expression（DATA.md §8.3 规范式）', tag, c1.expression, 'y = 0 + 1*cos(1*w*(x - 0)) + 0*sin(1*w*(x - 0))');
    eqCheck('B-10 notes[0]（局部拟合，a、b 写数值）', tag, c1.notes[0], '局部拟合，仅在 x ∈ [0, 4] 内有效');
    sampleCheck('B-10', c1, 0.5, Math.cos(PI / 4), 1e-6); // 0.7071067811865476
    sampleCheck('B-10', c1, 1, 0, 1e-6);
    sampleCheck('B-10', c1, 3, 0, 1e-6);
  }
}

// --- B-12 锁定傅里叶项数（写死 n=5）：ctx.redundancyMin=0（模拟锁定强制 0，契约 C-13），fixedTerms=2 ---
{
  const ctx = mkCtx(1, 0); // 锁定路径由调用方把 ctx.redundancyMin 置 0，solver 不感知 lockType
  const tag = 'B-12 锁定 K=2，n=5';
  const cands = solveFourier(ctx, b10pts, 2);
  eqCheck('B-12 候选数（锁定 K 只解该 K、一条候选）', tag, cands.length, 1);
  const c2 = at(cands, 0);
  if (c2) {
    eqCheck('B-12 key', tag, c2.key, 'fourier:2');
    eqCheck('B-12 terms', tag, c2.terms, 2);
    eqCheck('B-12 paramCount = 2K+1', tag, c2.paramCount, 5);
    eqCheck('B-12 redundant（n=5 ≥ 2K+1=5，锁定 redundancyMin=0）', tag, c2.redundant, false);
    notesContainCheck('B-12 notes 含插值提示（n === paramCount）', tag, c2, '点数等于参数数，结果为插值，外推不可靠');
    console.log(
      `    打印：B-12 实得 applicable=${String(c2.applicable)}, skipReason=${String(c2.skipReason)}, confidence=${String(c2.confidence)}，系数=[${c2.coefficients.map((co) => `${co.name}=${co.value.toPrecision(6)}`).join(', ')}]，notes=${JSON.stringify(c2.notes)}（供肉眼）`,
    );
  }
}

// --- B-12 补充对照：同一 5 点集锁定 K=1（n=5 ≥ 5，不触碰 n = 2K+1 边界）→ 正常解出 ---
{
  const ctx = mkCtx(1, 0);
  const tag = 'B-12 补充 锁定 K=1，n=5';
  const cands = solveFourier(ctx, b10pts, 1);
  eqCheck('B-12 补充 候选数', tag, cands.length, 1);
  const c1 = at(cands, 0);
  if (c1) {
    eqCheck('B-12 补充 key', tag, c1.key, 'fourier:1');
    eqCheck('B-12 补充 applicable', tag, c1.applicable, true);
    eqCheck('B-12 补充 confidence（锁定路径豁免冗余后正常解出）', tag, c1.confidence, FIT_CONFIDENCE.EXACT);
    eqCheck('B-12 补充 redundant（n=5 ≥ 3+0）', tag, c1.redundant, false);
  }
}

// --- B-09 点数不足逐组（最低 5 点）：n=1..4 各一组 → points-insufficient；对照 n=5 正常产出 ---
{
  const groups: [number, RawPoint[]][] = [
    [1, [real2('b9a', 2, 3)]],
    [2, [real2('b9a', 0, 1), real2('b9b', 2, 3)]],
    [3, [real2('b9a', 0, 1), real2('b9b', 1, 2), real2('b9c', 2, 3)]],
    [4, [real2('b9a', 0, 1), real2('b9b', 1, 2), real2('b9c', 2, 3), real2('b9d', 3, 4)]],
  ];
  for (const [nCount, pts] of groups) {
    const cands = solveFourier(mkCtx(4), pts, null);
    eqCheck(`B-09 n=${nCount} 候选数（无 K 语义守卫记录一条）`, `B-09 n=${nCount}`, cands.length, 1);
    eqCheck(`B-09 n=${nCount} applicable`, `B-09 n=${nCount}`, at(cands, 0)?.applicable, false);
    eqCheck(`B-09 n=${nCount} skipReason`, `B-09 n=${nCount}`, at(cands, 0)?.skipReason, 'points-insufficient');
  }
  // 对照：n=5 正常产出候选（复用 B-10 点集）
  const ok5 = solveFourier(mkCtx(1), b10pts, null);
  eqCheck('B-09 对照 n=5 applicable', 'B-09 n=5', at(ok5, 0)?.applicable, true);
  eqCheck('B-09 对照 n=5 候选数', 'B-09 n=5', ok5.length, 1);
}

// ============================================================
// 三、异常防御段（solver 不抛错：n=0、含 NaN 分量点、锁定路径点数不足、非法 fixedTerms）
// ============================================================
console.log('\n三、异常防御段（solver 不抛错）:');
{
  const ctxDef = mkCtx(1);
  // n=0 空数组 → points-insufficient
  {
    const empty: RawPoint[] = [];
    let ok = false;
    let detail = '';
    try {
      const cands = solveFourier(ctxDef, empty, null);
      ok = cands.length === 1 && at(cands, 0)?.applicable === false && at(cands, 0)?.skipReason === 'points-insufficient';
      detail = `实得 length=${cands.length}, applicable=${String(at(cands, 0)?.applicable)}, skipReason=${String(at(cands, 0)?.skipReason)}（期望不抛错 + false/points-insufficient）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 n=0 fourier', ok, detail);
  }
  // 含 NaN y 分量的 5 点（保证越过 n<5 检查，命中 degenerate 分支）
  {
    const nanPts = [
      real2('na', 0, 1),
      real2('nb', 1, Number.NaN),
      real2('nc', 2, 1),
      real2('nd', 3, 0),
      real2('ne', 4, 1),
    ];
    let ok = false;
    let detail = '';
    try {
      const cands = solveFourier(ctxDef, nanPts, null);
      ok = cands.length === 1 && at(cands, 0)?.applicable === false && at(cands, 0)?.skipReason === 'degenerate';
      detail = `实得 length=${cands.length}, applicable=${String(at(cands, 0)?.applicable)}, skipReason=${String(at(cands, 0)?.skipReason)}（期望不抛错 + false/degenerate）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 含NaN y 点 fourier（n=5）', ok, detail);
  }
  // 含 NaN x 分量的 5 点 → degenerate
  {
    const nanPts = [
      real2('na', Number.NaN, 1),
      real2('nb', 1, 0),
      real2('nc', 2, 1),
      real2('nd', 3, 0),
      real2('ne', 4, 1),
    ];
    let ok = false;
    let detail = '';
    try {
      const cands = solveFourier(ctxDef, nanPts, null);
      ok = cands.length === 1 && at(cands, 0)?.applicable === false && at(cands, 0)?.skipReason === 'degenerate';
      detail = `实得 length=${cands.length}, applicable=${String(at(cands, 0)?.applicable)}, skipReason=${String(at(cands, 0)?.skipReason)}（期望不抛错 + false/degenerate）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 含NaN x 点 fourier（n=5）', ok, detail);
  }
  // 锁定路径点数不足：n=5、fixedTerms=3（2K+1=7 > 5）→ points-insufficient，key 携带 K
  {
    let ok = false;
    let detail = '';
    try {
      const cands = solveFourier(ctxDef, b10pts, 3);
      ok = cands.length === 1 && at(cands, 0)?.key === 'fourier:3' && at(cands, 0)?.applicable === false && at(cands, 0)?.skipReason === 'points-insufficient';
      detail = `实得 length=${cands.length}, key=${String(at(cands, 0)?.key)}, applicable=${String(at(cands, 0)?.applicable)}, skipReason=${String(at(cands, 0)?.skipReason)}（期望不抛错 + fourier:3/false/points-insufficient）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 锁定 K=3 但 n=5 点数不足', ok, detail);
  }
  // 非法 fixedTerms=0（fitPoints 层会先行校验 1..8；直调防御）→ 不抛错、applicable=false
  {
    let ok = false;
    let detail = '';
    try {
      const cands = solveFourier(ctxDef, b10pts, 0);
      ok = cands.length === 1 && at(cands, 0)?.applicable === false && (at(cands, 0)?.skipReason ?? null) !== null;
      detail = `实得 length=${cands.length}, applicable=${String(at(cands, 0)?.applicable)}, skipReason=${String(at(cands, 0)?.skipReason)}（期望不抛错 + false/合法 skipReason）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 非法 fixedTerms=0（直调防御）', ok, detail);
  }
}

// ============================================================
// 四、参数说明 + 末行汇总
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
