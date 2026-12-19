// debug/debug-fit-complex.ts — T2.9 复变求解器验收脚本
//（TEST.md §1.2/§1.3 debug 规范、§3 G-10、§4 B-01/B-09）
// 无参数，用例与期望值全部内置（期望值来自 docs/TEST.md 与任务口径）；ε 写死在用例里。
// 注：候选取值规则（阶 1/阶 2 谁胜出等）属 T2.10 fitPoints 主流程，本脚本只验 solver 层。
import { FIT_CONFIDENCE, FIT_THRESHOLDS, POINT_KIND } from '../src/core/appMeta';
import { solveComplex } from '../src/core/fit/complex';
import type { CandidateRecord, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-complex ===');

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

/** complex 点：z = x + i·y，w = wRe + i·wIm */
function cxPt(id: string, x: number, y: number, wRe: number, wIm: number): RawPoint {
  return { id, kind: POINT_KIND.COMPLEX, x, y, wRe, wIm };
}

/** w = z 的 complex 点（G-10 同款几何坐标） */
function cxIdentity(id: string, x: number, y: number): RawPoint {
  return cxPt(id, x, y, x, y);
}

/**
 * 构造 SolveContext：epsilon = EPSILON_SCALE × scale（契约 C-18）。
 * G-10 用例 mkCtx(2) 恰为任务口径写死值 { scale: 2, epsilon: 2e-6, acceptNrmse: 0.01, failNrmse: 0.05, redundancyMin: 1 }。
 */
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
function notesContainCheck(name: string, tag: string, cand: CandidateRecord, sub: string, expected: '含' | '不含' = '含'): void {
  const has = cand.notes.some((s) => s.includes(sub)) ? '含' : '不含';
  eqCheck(name, tag, has, expected);
}

/** 抽样点求值（核对逻辑，不是被测逻辑；与契约 C-16「渲染用系数直接求值」同口径）：
 * 阶 1 ŵ = (aRe + aIm·i) + (bRe + bIm·i)·z，实部 = aRe + bRe·x − bIm·y，虚部 = aIm + bIm·x + bRe·y。 */
function evalW1(cand: CandidateRecord, x: number, y: number): { re: number; im: number } {
  const v = (name: string): number => coefOf(cand, name);
  return {
    re: v('aRe') + v('bRe') * x - v('bIm') * y,
    im: v('aIm') + v('bIm') * x + v('bRe') * y,
  };
}

/** 抽样点对照：打印 z = x+yi → 实得 w（期望 w，|ΔRe|/|ΔIm|）并断言两分量 |差| ≤ ε */
function sampleCheck(tag: string, cand: CandidateRecord, x: number, y: number, expRe: number, expIm: number, eps: number): void {
  const w = evalW1(cand, x, y);
  const dRe = Math.abs(w.re - expRe);
  const dIm = Math.abs(w.im - expIm);
  report(
    `${tag} 抽样点 z=${x}+${y}i`,
    dRe <= eps && dIm <= eps,
    `→ 实得 w = ${w.re} + (${w.im})i（期望 ${expRe} + (${expIm})i，|ΔRe| = ${dRe.toExponential(3)}，|ΔIm| = ${dIm.toExponential(3)}，ε = ${eps}）`,
  );
}

/**
 * 阶 2 弹性断言（n < 复参数个数的欠定情形，实系统 2n 行可能仍 ≥ 列数——linalg QR m<n 拒解的
 * 可能性自行处理，两种结果都合法，以实际为准打印）：
 * - 解出（applicable=true）：按 H-11/精确口径断言（confidence 非 null；exact 时进一步核对系数）。
 * - QR 拒解：skipReason === 'singular'。
 */
function order2FlexibleCheck(name: string, tag: string, o2: CandidateRecord, eps: number, exp: { aRe: number; aIm: number; bRe: number; bIm: number; cRe: number; cIm: number }): void {
  if (o2.applicable) {
    console.log(
      `    打印：${name} 阶2 解出，confidence=${String(o2.confidence)}（n 个复数方程联立为 2n 行实系统，行数 ≥ 列数故 QR 可解；供肉眼）`,
    );
    report(`${name} 阶2 confidence（解出口径，H-11：非 null 即保留）`, o2.confidence !== null, `实得 ${String(o2.confidence)}`);
    if (o2.confidence === FIT_CONFIDENCE.EXACT) {
      numCheck(`${name} 阶2 nrmse（exact 口径记 0）`, tag, o2.nrmse ?? Number.NaN, 0, 0);
      numCheck(`${name} 阶2 maxResidual ≤ ε`, tag, o2.maxResidual ?? Number.NaN, 0, eps);
      numCheck(`${name} 阶2 aRe ≈ ${exp.aRe}`, tag, coefOf(o2, 'aRe'), exp.aRe, eps);
      numCheck(`${name} 阶2 aIm ≈ ${exp.aIm}`, tag, coefOf(o2, 'aIm'), exp.aIm, eps);
      numCheck(`${name} 阶2 bRe ≈ ${exp.bRe}`, tag, coefOf(o2, 'bRe'), exp.bRe, eps);
      numCheck(`${name} 阶2 bIm ≈ ${exp.bIm}`, tag, coefOf(o2, 'bIm'), exp.bIm, eps);
      numCheck(`${name} 阶2 cRe ≈ ${exp.cRe}`, tag, coefOf(o2, 'cRe'), exp.cRe, eps);
      numCheck(`${name} 阶2 cIm ≈ ${exp.cIm}`, tag, coefOf(o2, 'cIm'), exp.cIm, eps);
    }
  } else {
    console.log(`    打印：${name} 阶2 QR 拒解 → applicable=false（欠定被判 singular，供肉眼）`);
    eqCheck(`${name} 阶2 skipReason（QR 拒解口径）`, tag, o2.skipReason, 'singular');
  }
}

// G-10 点集（TEST.md §3）：z = 1+0i, 0+1i, 1+1i, 2+0i, 0+2i，w = z（5 点）
const G10_GEO: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 0],
  [0, 2],
];
const g10pts: RawPoint[] = G10_GEO.map(([x, y], i) => cxIdentity(`g10-${i}`, x, y));

// ============================================================
// 一、G-10 复变（期望值来自 TEST.md §3，scale = scaleW = 2，ε = 2e-6）
// ============================================================
console.log('\n一、G-10 复变（z = 1, i, 1+i, 2, 2i，w = z，5 点 complex，scale=2）:');
{
  const ctx = mkCtx(2);
  const tag = 'G-10 5 点 w=z scale=2';
  const cands = solveComplex(ctx, g10pts);

  // 两条候选：阶 1 在前、阶 2 在后
  eqCheck('G-10 候选数（阶 1/阶 2 各一条）', tag, cands.length, 2);
  eqCheck('G-10 候选[0] key（complex:1）', tag, at(cands, 0)?.key, 'complex:1');
  eqCheck('G-10 候选[1] key（complex:2）', tag, at(cands, 1)?.key, 'complex:2');

  // --- 阶 1：order=1，paramCount=4，confidence='exact'，nrmse=0，系数 aRe≈0、aIm≈0、bRe≈1、bIm≈0 ---
  const o1 = at(cands, 0);
  if (o1) {
    eqCheck('G-10 阶1 type/order/template', tag, `${o1.type}/${String(o1.order)}/${String(o1.template)}`, 'complex/1/null');
    eqCheck('G-10 阶1 terms = null', tag, String(o1.terms), 'null');
    eqCheck('G-10 阶1 paramCount', tag, o1.paramCount, 4);
    eqCheck('G-10 阶1 applicable', tag, o1.applicable, true);
    eqCheck('G-10 阶1 skipReason', tag, String(o1.skipReason), 'null');
    eqCheck('G-10 阶1 confidence', tag, o1.confidence, FIT_CONFIDENCE.EXACT);
    numCheck('G-10 阶1 nrmse', tag, o1.nrmse ?? Number.NaN, 0, 0);
    numCheck('G-10 阶1 maxResidual ≤ ε', tag, o1.maxResidual ?? Number.NaN, 0, 2e-6);
    numCheck('G-10 阶1 r2', tag, o1.r2 ?? Number.NaN, 1, 1e-9);
    eqCheck('G-10 阶1 redundant（5 ≥ 4+1）', tag, o1.redundant, false);
    eqCheck('G-10 阶1 scale（契约 C-18）', tag, o1.scale, 2);
    eqCheck('G-10 阶1 epsilon（契约 C-18）', tag, o1.epsilon, 2e-6);
    numCheck('G-10 阶1 aRe ≈ 0', tag, coefOf(o1, 'aRe'), 0, 2e-6);
    numCheck('G-10 阶1 aIm ≈ 0', tag, coefOf(o1, 'aIm'), 0, 2e-6);
    numCheck('G-10 阶1 bRe ≈ 1', tag, coefOf(o1, 'bRe'), 1, 2e-6);
    numCheck('G-10 阶1 bIm ≈ 0', tag, coefOf(o1, 'bIm'), 0, 2e-6);
    eqCheck('G-10 阶1 expression（DATA.md §8.3 规范式）', tag, o1.expression, 'w = (0 + 0i) + (1 + 0i)*z');
    notesContainCheck('G-10 阶1 notes 含投影维度提示', tag, o1, '投影维度：Re(z)–Re(w)');
    notesContainCheck('G-10 阶1 notes 不含插值提示（n=5 ≠ paramCount=4）', tag, o1, '点数等于参数数', '不含');
    // domain = 数据 z 范围（x、y 分量）
    numCheck('G-10 阶1 domain.xMin', tag, o1.domain?.xMin ?? Number.NaN, 0, 2e-6);
    numCheck('G-10 阶1 domain.xMax', tag, o1.domain?.xMax ?? Number.NaN, 2, 2e-6);
    numCheck('G-10 阶1 domain.yMin', tag, o1.domain?.yMin ?? Number.NaN, 0, 2e-6);
    numCheck('G-10 阶1 domain.yMax', tag, o1.domain?.yMax ?? Number.NaN, 2, 2e-6);
    // 抽样点（用系数手算 ŵ = (aRe + aIm·i) + (bRe + bIm·i)·z 对照真值，实部差/虚部差 ≤ ε）
    sampleCheck('G-10 阶1', o1, 3, 1, 3, 1, 2e-6);
    sampleCheck('G-10 阶1', o1, -1, 2, -1, 2, 2e-6);
  }

  // --- 阶 2：order=2，paramCount=6，n=5 < 6+1 → redundant=true（不进自动采用池，T2.10 的事） ---
  const o2 = at(cands, 1);
  if (o2) {
    eqCheck('G-10 阶2 type/order', tag, `${o2.type}/${String(o2.order)}`, 'complex/2');
    eqCheck('G-10 阶2 paramCount', tag, o2.paramCount, 6);
    eqCheck('G-10 阶2 redundant（5 < 6+1）', tag, o2.redundant, true);
    notesContainCheck('G-10 阶2 notes 含投影维度提示', tag, o2, '投影维度：Re(z)–Re(w)');
    // n=5 < 复参数个数 3 的欠定情形：实系统 10 行 ≥ 6 列，QR 是否拒解以实际为准（弹性断言）
    order2FlexibleCheck('G-10', tag, o2, 2e-6, { aRe: 0, aIm: 0, bRe: 1, bIm: 0, cRe: 0, cIm: 0 });
  }

  // 全候选一览（供肉眼：此处只产候选不排序，取值规则归 T2.10）
  console.log('    候选表：');
  for (const c of cands) {
    console.log(
      `      ${c.key}: order=${String(c.order)} paramCount=${c.paramCount} nrmse=${String(c.nrmse)} confidence=${String(c.confidence)} redundant=${String(c.redundant)} skipReason=${String(c.skipReason)} expression=${c.expression ?? 'null'}`,
    );
  }
  console.log(`    打印：阶1 notes=${JSON.stringify(at(cands, 0)?.notes ?? [])}（供肉眼）`);
  console.log(`    打印：阶2 notes=${JSON.stringify(at(cands, 1)?.notes ?? [])}（供肉眼）`);
}

// ============================================================
// 二、not-complex（kind 门槛优先于点数判定）
// ============================================================
console.log('\n二、not-complex（kind 非 complex）:');

// kind='real2' 的 5 点（x,y 同 G-10 几何坐标，无 w 分量）
{
  const pts: RawPoint[] = G10_GEO.map(([x, y], i) => ({ id: `nr2-${i}`, kind: POINT_KIND.REAL2, x, y }));
  let ok = false;
  let detail = '';
  try {
    const cands = solveComplex(mkCtx(2), pts);
    const c0 = at(cands, 0);
    ok =
      cands.length === 1 &&
      c0?.applicable === false &&
      c0?.skipReason === 'not-complex' &&
      c0?.key === 'complex:0';
    detail = `实得 length=${cands.length}, key=${String(c0?.key)}, applicable=${String(c0?.applicable)}, skipReason=${String(c0?.skipReason)}（期望 1 条 / complex:0 / false / not-complex）`;
  } catch (e) {
    detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
  }
  report('not-complex kind=real2 5 点', ok, detail);
}

// kind='real3' 的 5 点（x,y 同 G-10，z = x+y）→ 同样 not-complex
{
  const pts: RawPoint[] = G10_GEO.map(([x, y], i) => ({ id: `nr3-${i}`, kind: POINT_KIND.REAL3, x, y, z: x + y }));
  let ok = false;
  let detail = '';
  try {
    const cands = solveComplex(mkCtx(2), pts);
    const c0 = at(cands, 0);
    ok =
      cands.length === 1 &&
      c0?.applicable === false &&
      c0?.skipReason === 'not-complex' &&
      c0?.key === 'complex:0';
    detail = `实得 length=${cands.length}, key=${String(c0?.key)}, applicable=${String(c0?.applicable)}, skipReason=${String(c0?.skipReason)}（期望 1 条 / complex:0 / false / not-complex）`;
  } catch (e) {
    detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
  }
  report('not-complex kind=real3 5 点', ok, detail);
}

// kind='complex' 但 n=3 → points-insufficient（对照：kind 门槛通过后点数才判定，阶 1/阶 2 两条记录）
{
  const pts: RawPoint[] = [
    cxIdentity('n3a', 0, 0),
    cxIdentity('n3b', 1, 0),
    cxIdentity('n3c', 0, 1),
  ];
  let ok = false;
  let detail = '';
  try {
    const cands = solveComplex(mkCtx(2), pts);
    const c0 = at(cands, 0);
    const c1 = at(cands, 1);
    ok =
      cands.length === 2 &&
      c0?.applicable === false &&
      c0?.skipReason === 'points-insufficient' &&
      c0?.key === 'complex:1' &&
      c1?.applicable === false &&
      c1?.skipReason === 'points-insufficient' &&
      c1?.key === 'complex:2';
    detail = `实得 length=${cands.length}, [key/applicable/skipReason]=[${cands
      .map((c) => `${c.key}/${String(c.applicable)}/${String(c.skipReason)}`)
      .join(', ')}]（期望 2 条 / complex:1、complex:2 / false / points-insufficient）`;
  } catch (e) {
    detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
  }
  report('kind=complex 但 n=3 → points-insufficient', ok, detail);
}

// ============================================================
// 三、B-01 / B-09 点数不足（TEST.md §4）
// ============================================================
console.log('\n三、B-01 / B-09 点数不足:');

// B-09：n=1..3（kind='complex'）→ 阶 1/阶 2 均 points-insufficient
{
  const groups: [number, RawPoint[]][] = [
    [1, [cxIdentity('b9a', 1, 0)]],
    [2, [cxIdentity('b9a', 0, 0), cxIdentity('b9b', 1, 1)]],
    [3, [cxIdentity('b9a', 0, 0), cxIdentity('b9b', 1, 0), cxIdentity('b9c', 0, 1)]],
  ];
  for (const [nCount, pts] of groups) {
    let ok = false;
    let detail = '';
    try {
      const cands = solveComplex(mkCtx(2), pts);
      const c0 = at(cands, 0);
      const c1 = at(cands, 1);
      ok =
        cands.length === 2 &&
        c0?.key === 'complex:1' &&
        c0?.applicable === false &&
        c0?.skipReason === 'points-insufficient' &&
        c1?.key === 'complex:2' &&
        c1?.applicable === false &&
        c1?.skipReason === 'points-insufficient';
      detail = `实得 length=${cands.length}, skipReason=[${cands.map((c) => String(c.skipReason)).join(', ')}]（期望 2 条均 points-insufficient）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report(`B-09 n=${nCount}（complex）`, ok, detail);
  }

  // B-01 关联：单点 z=1+0i（complex）→ 阶 1/阶 2 均 points-insufficient（两条记录）
  {
    const cands = solveComplex(mkCtx(2), [cxIdentity('b01', 1, 0)]);
    const c0 = at(cands, 0);
    const c1 = at(cands, 1);
    eqCheck('B-01 候选数（阶 1/阶 2 两条记录）', 'B-01 单点 z=1+0i', cands.length, 2);
    eqCheck('B-01 阶1 applicable', 'B-01 单点 z=1+0i', c0?.applicable, false);
    eqCheck('B-01 阶1 skipReason', 'B-01 单点 z=1+0i', c0?.skipReason, 'points-insufficient');
    eqCheck('B-01 阶1 key/paramCount', 'B-01 单点 z=1+0i', `${String(c0?.key)}/${String(c0?.paramCount)}`, 'complex:1/4');
    eqCheck('B-01 阶2 applicable', 'B-01 单点 z=1+0i', c1?.applicable, false);
    eqCheck('B-01 阶2 skipReason', 'B-01 单点 z=1+0i', c1?.skipReason, 'points-insufficient');
    eqCheck('B-01 阶2 key/paramCount', 'B-01 单点 z=1+0i', `${String(c1?.key)}/${String(c1?.paramCount)}`, 'complex:2/6');
  }

  // B-09 对照：n=4 可解（w=z 的 4 点 (0,0),(1,0),(0,1),(1,1)）→ 阶 1 正常解出（a≈0、b≈1）
  {
    const pts: RawPoint[] = [
      cxIdentity('b9c-0', 0, 0),
      cxIdentity('b9c-1', 1, 0),
      cxIdentity('b9c-2', 0, 1),
      cxIdentity('b9c-3', 1, 1),
    ];
    const ctx = mkCtx(1); // scaleW = max(1, max(|wRe|, |wIm|)) = 1 → ε = 1e-6
    const tag = 'B-09 对照 n=4 w=z';
    const cands = solveComplex(ctx, pts);
    eqCheck('B-09 对照 候选数', tag, cands.length, 2);
    const o1 = at(cands, 0);
    if (o1) {
      eqCheck('B-09 对照 阶1 applicable', tag, o1.applicable, true);
      eqCheck('B-09 对照 阶1 confidence', tag, o1.confidence, FIT_CONFIDENCE.EXACT);
      eqCheck('B-09 对照 阶1 redundant（n=4 < 4+1）', tag, o1.redundant, true);
      numCheck('B-09 对照 阶1 aRe ≈ 0', tag, coefOf(o1, 'aRe'), 0, 1e-6);
      numCheck('B-09 对照 阶1 aIm ≈ 0', tag, coefOf(o1, 'aIm'), 0, 1e-6);
      numCheck('B-09 对照 阶1 bRe ≈ 1', tag, coefOf(o1, 'bRe'), 1, 1e-6);
      numCheck('B-09 对照 阶1 bIm ≈ 0', tag, coefOf(o1, 'bIm'), 0, 1e-6);
      // n=4 === paramCount=4 → 追加插值提示（契约 C-1）
      notesContainCheck('B-09 对照 阶1 notes 含插值提示（n === paramCount）', tag, o1, '点数等于参数数，结果为插值，外推不可靠');
      eqCheck('B-09 对照 阶1 expression', tag, o1.expression, 'w = (0 + 0i) + (1 + 0i)*z');
      sampleCheck('B-09 对照 阶1', o1, 2, 3, 2, 3, 1e-6);
      sampleCheck('B-09 对照 阶1', o1, -2, 1, -2, 1, 1e-6);
    }
    const o2 = at(cands, 1);
    if (o2) {
      eqCheck('B-09 对照 阶2 redundant（4 < 6+1）', tag, o2.redundant, true);
      // n=4：实系统 8 行 ≥ 6 列，QR 是否拒解以实际为准（弹性断言）
      order2FlexibleCheck('B-09 对照', tag, o2, 1e-6, { aRe: 0, aIm: 0, bRe: 1, bIm: 0, cRe: 0, cIm: 0 });
    }
  }
}

// ============================================================
// 四、异常防御段（solver 不抛错：n=0、含 NaN wRe/wIm）
// ============================================================
console.log('\n四、异常防御段（solver 不抛错）:');
{
  const ctx = mkCtx(2);
  // n=0（complex 语境的空数组）→ 不抛错、applicable=false、points-insufficient
  {
    const empty: RawPoint[] = [];
    let ok = false;
    let detail = '';
    try {
      const cands = solveComplex(ctx, empty);
      const c0 = at(cands, 0);
      ok =
        cands.length === 2 &&
        c0?.applicable === false &&
        c0?.skipReason === 'points-insufficient';
      detail = `实得 length=${cands.length}, applicable=${String(c0?.applicable)}, skipReason=${String(c0?.skipReason)}（期望不抛错 + 2 条均 false/points-insufficient）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 n=0 complex', ok, detail);
  }
  // 5 点含 NaN wRe / wIm 分量 → 不抛错、applicable=false、degenerate
  {
    const pts: RawPoint[] = g10pts.map((p, i) =>
      cxPt(`nnan-${i}`, p.x, p.y, i === 0 ? Number.NaN : (p.wRe ?? 0), i === 2 ? Number.NaN : (p.wIm ?? 0)),
    );
    let ok = false;
    let detail = '';
    try {
      const cands = solveComplex(ctx, pts);
      const c0 = at(cands, 0);
      const c1 = at(cands, 1);
      ok =
        cands.length === 2 &&
        c0?.applicable === false &&
        c0?.skipReason === 'degenerate' &&
        c1?.applicable === false &&
        c1?.skipReason === 'degenerate';
      detail = `实得 length=${cands.length}, skipReason=[${cands.map((c) => String(c.skipReason)).join(', ')}]（期望不抛错 + 2 条均 false/degenerate）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 含 NaN wRe/wIm 分量 complex（n=5）', ok, detail);
  }
}

// ============================================================
// 五、随机往返自洽 50 次（TEST.md §6 随机段精神的小型替代：随机复系数生成 w → 拟合回 a/b，
//     防止联立方程实/虚部列错位。随机源为固定种子 LCG，确定性可复现）
// ============================================================
console.log('\n五、随机往返自洽 50 次（固定种子 LCG，阶 1）:');
{
  // 固定种子线性同余发生器（确定性，无时间依赖）
  let seed = 20260929 >>> 0;
  const rng = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let pass = 0;
  let sampleLine = '';
  for (let t = 0; t < 50; t++) {
    const n = 5 + Math.floor(rng() * 5); // 5..9 点
    const aRe = (rng() * 2 - 1) * 3;
    const aIm = (rng() * 2 - 1) * 3;
    const bRe = (rng() * 2 - 1) * 3;
    const bIm = (rng() * 2 - 1) * 3;
    // 调用方口径（契约 C-18）：scaleW = max(1, max(|wRe|, |wIm|))
    let scale = 1;
    const pts: RawPoint[] = [];
    for (let i = 0; i < n; i++) {
      const x = (rng() * 2 - 1) * 5;
      const y = (rng() * 2 - 1) * 5;
      const u = aRe + bRe * x - bIm * y; // w 实部 = a + b·z 的实部
      const v = aIm + bIm * x + bRe * y; // w 虚部
      scale = Math.max(scale, Math.abs(u), Math.abs(v));
      pts.push(cxPt(`rnd-${t}-${i}`, x, y, u, v));
    }
    const eps = FIT_THRESHOLDS.EPSILON_SCALE * scale;
    const ctx: SolveContext = { scale, epsilon: eps, acceptNrmse: 0.01, failNrmse: 0.05, redundancyMin: 1 };
    const cands = solveComplex(ctx, pts);
    const o1 = at(cands, 0);
    const coefOk =
      o1 !== undefined &&
      o1.key === 'complex:1' &&
      o1.applicable === true &&
      o1.confidence !== null &&
      Math.abs(coefOf(o1, 'aRe') - aRe) <= eps &&
      Math.abs(coefOf(o1, 'aIm') - aIm) <= eps &&
      Math.abs(coefOf(o1, 'bRe') - bRe) <= eps &&
      Math.abs(coefOf(o1, 'bIm') - bIm) <= eps &&
      (o1.nrmse ?? 1) <= 0.01;
    if (coefOk) {
      pass += 1;
      if (t === 0) {
        sampleLine = `样例（第 1 次，n=${n}）：真值 a = ${aRe.toFixed(4)} + (${aIm.toFixed(4)})i, b = ${bRe.toFixed(4)} + (${bIm.toFixed(4)})i → 拟回 a = ${coefOf(o1, 'aRe').toFixed(4)} + (${coefOf(o1, 'aIm').toFixed(4)})i, b = ${coefOf(o1, 'bRe').toFixed(4)} + (${coefOf(o1, 'bIm').toFixed(4)})i, nrmse = ${String(o1.nrmse)}`;
      }
    } else if (sampleLine === '') {
      sampleLine = `失败样例（第 ${t + 1} 次，n=${n}）：真值 a = ${aRe.toFixed(4)} + (${aIm.toFixed(4)})i, b = ${bRe.toFixed(4)} + (${bIm.toFixed(4)})i, 实得 applicable=${String(o1?.applicable)}, confidence=${String(o1?.confidence)}, nrmse=${String(o1?.nrmse)}`;
    }
  }
  const ok = pass === 50;
  report('随机往返 a/b 复原 + nrmse ≤ 0.01', ok, `实得 ${pass}/50 通过（期望 50/50）`);
  console.log(`    打印：${sampleLine}（供肉眼）`);
}

// ============================================================
// 六、参数说明 + 末行汇总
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
