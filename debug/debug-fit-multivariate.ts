// debug/debug-fit-multivariate.ts — T2.8 多元求解器验收脚本
//（TEST.md §1.2/§1.3 debug 规范、§3 G-09、§4 B-01/B-09）
// 无参数，用例与期望值全部内置（期望值来自 docs/TEST.md 与任务口径）；ε 写死在用例里。
// 注：候选取值规则（阶 1/阶 2 谁胜出等）属 T2.10 fitPoints 主流程，本脚本只验 solver 层。
import { FIT_CONFIDENCE, FIT_THRESHOLDS, POINT_KIND } from '../src/core/appMeta';
import { solveMultivariate } from '../src/core/fit/multivariate';
import type { CandidateRecord, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-multivariate ===');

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

function real3(id: string, x: number, y: number, z: number): RawPoint {
  return { id, kind: POINT_KIND.REAL3, x, y, z };
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

/** complex 点：z 的实部/虚部为 (x, y)，w = z（G-10 同款几何坐标） */
function complexPt(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.COMPLEX, x, y, wRe: x, wIm: y };
}

/**
 * 构造 SolveContext：epsilon = EPSILON_SCALE × scale（契约 C-18）。
 * G-09 用例 mkCtx(9) 恰为任务口径写死值 { scale: 9, epsilon: 9e-6, acceptNrmse: 0.01, failNrmse: 0.05, redundancyMin: 1 }。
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
function notesContainCheck(name: string, tag: string, cand: CandidateRecord, sub: string): void {
  const has = cand.notes.some((s) => s.includes(sub)) ? '含' : '不含';
  eqCheck(name, tag, has, '含');
}

/** 抽样点对照（核对逻辑，不是被测逻辑；与契约 C-16「渲染用系数直接求值」同口径）：
 * 阶 1 ẑ = a + b*x + c*y；阶 2 ẑ = a + b*x + c*y + d*x² + e*x*y + f*y²。 */
function evalMv(cand: CandidateRecord, x: number, y: number): number {
  const v = (name: string): number => coefOf(cand, name);
  const base = v('a') + v('b') * x + v('c') * y;
  if (cand.order === 1) return base;
  return base + v('d') * x * x + v('e') * x * y + v('f') * y * y;
}

/** 抽样点对照：打印 (x, y) → 实得 z（期望 z，差值）并断言 |差| ≤ ε */
function sampleCheck(tag: string, cand: CandidateRecord, x: number, y: number, expectedZ: number, eps: number): void {
  const got = evalMv(cand, x, y);
  const diff = Math.abs(got - expectedZ);
  report(
    `${tag} 抽样点 (x=${x}, y=${y})`,
    diff <= eps,
    `→ 实得 ${got}（期望 ${expectedZ}，差值 ${diff.toExponential(3)}，ε = ${eps}）`,
  );
}

// G-09 点集（TEST.md §3）：z = 1 + 2x + 3y，8 点全部 real3
const G9_GEO: readonly [number, number, number][] = [
  [0, 0, 1],
  [1, 0, 3],
  [0, 1, 4],
  [1, 1, 6],
  [2, 0, 5],
  [0, 2, 7],
  [2, 1, 8],
  [1, 2, 9],
];
const g9pts: RawPoint[] = G9_GEO.map(([x, y, z], i) => real3(`g9-${i}`, x, y, z));

// ============================================================
// 一、G-09 多元（期望值来自 TEST.md §3，scale = scaleZ = 9，ε = 9e-6）
// ============================================================
console.log('\n一、G-09 多元（z = 1 + 2x + 3y，8 点 real3，scale=9）:');
{
  const ctx = mkCtx(9);
  const tag = 'G-09 8 点 z=1+2x+3y scale=9';
  const cands = solveMultivariate(ctx, g9pts);

  // 两条候选：阶 1 在前、阶 2 在后
  eqCheck('G-09 候选数（阶 1/阶 2 各一条）', tag, cands.length, 2);
  eqCheck('G-09 候选[0] key（multivariate:1）', tag, at(cands, 0)?.key, 'multivariate:1');
  eqCheck('G-09 候选[1] key（multivariate:2）', tag, at(cands, 1)?.key, 'multivariate:2');

  // --- 阶 1：order=1，paramCount=3，confidence='exact'，nrmse=0，系数 a≈1、b≈2、c≈3 ---
  const o1 = at(cands, 0);
  if (o1) {
    eqCheck('G-09 阶1 type/order/template', tag, `${o1.type}/${String(o1.order)}/${String(o1.template)}`, 'multivariate/1/null');
    eqCheck('G-09 阶1 terms = null', tag, String(o1.terms), 'null');
    eqCheck('G-09 阶1 paramCount', tag, o1.paramCount, 3);
    eqCheck('G-09 阶1 applicable', tag, o1.applicable, true);
    eqCheck('G-09 阶1 skipReason', tag, String(o1.skipReason), 'null');
    eqCheck('G-09 阶1 confidence', tag, o1.confidence, FIT_CONFIDENCE.EXACT);
    numCheck('G-09 阶1 nrmse', tag, o1.nrmse ?? Number.NaN, 0, 0);
    numCheck('G-09 阶1 maxResidual ≤ ε', tag, o1.maxResidual ?? Number.NaN, 0, 9e-6);
    numCheck('G-09 阶1 r2', tag, o1.r2 ?? Number.NaN, 1, 1e-9);
    eqCheck('G-09 阶1 redundant（8 ≥ 3+1）', tag, o1.redundant, false);
    eqCheck('G-09 阶1 scale（契约 C-18）', tag, o1.scale, 9);
    eqCheck('G-09 阶1 epsilon（契约 C-18）', tag, o1.epsilon, 9e-6);
    numCheck('G-09 阶1 a ≈ 1', tag, coefOf(o1, 'a'), 1, 9e-6);
    numCheck('G-09 阶1 b ≈ 2', tag, coefOf(o1, 'b'), 2, 9e-6);
    numCheck('G-09 阶1 c ≈ 3', tag, coefOf(o1, 'c'), 3, 9e-6);
    eqCheck('G-09 阶1 expression（DATA.md §8.3 规范式）', tag, o1.expression, 'z = 1 + 2*x + 3*y');
    notesContainCheck('G-09 阶1 notes 含投影截面提示', tag, o1, '投影维度：y = 1 截面');
    // domain = 数据 x、y 范围
    numCheck('G-09 阶1 domain.xMin', tag, o1.domain?.xMin ?? Number.NaN, 0, 9e-6);
    numCheck('G-09 阶1 domain.xMax', tag, o1.domain?.xMax ?? Number.NaN, 2, 9e-6);
    numCheck('G-09 阶1 domain.yMin', tag, o1.domain?.yMin ?? Number.NaN, 0, 9e-6);
    numCheck('G-09 阶1 domain.yMax', tag, o1.domain?.yMax ?? Number.NaN, 2, 9e-6);
    // 抽样点（用系数手算 z = a + b*x + c*y 对照真值）
    sampleCheck('G-09 阶1', o1, 3, 1, 10, 9e-6);
    sampleCheck('G-09 阶1', o1, 0.5, 0.5, 3.5, 9e-6);
    sampleCheck('G-09 阶1', o1, 2, 2, 11, 9e-6);
  }

  // --- 阶 2：order=2，paramCount=6，redundant=false（8 ≥ 6+1），confidence='exact'（d/e/f≈0） ---
  const o2 = at(cands, 1);
  if (o2) {
    eqCheck('G-09 阶2 type/order', tag, `${o2.type}/${String(o2.order)}`, 'multivariate/2');
    eqCheck('G-09 阶2 paramCount', tag, o2.paramCount, 6);
    eqCheck('G-09 阶2 applicable', tag, o2.applicable, true);
    eqCheck('G-09 阶2 skipReason', tag, String(o2.skipReason), 'null');
    eqCheck('G-09 阶2 confidence（d/e/f≈0，数据在阶 1 平面上）', tag, o2.confidence, FIT_CONFIDENCE.EXACT);
    numCheck('G-09 阶2 nrmse', tag, o2.nrmse ?? Number.NaN, 0, 0);
    numCheck('G-09 阶2 maxResidual ≤ ε', tag, o2.maxResidual ?? Number.NaN, 0, 9e-6);
    eqCheck('G-09 阶2 redundant（8 ≥ 6+1）', tag, o2.redundant, false);
    numCheck('G-09 阶2 a ≈ 1', tag, coefOf(o2, 'a'), 1, 9e-6);
    numCheck('G-09 阶2 b ≈ 2', tag, coefOf(o2, 'b'), 2, 9e-6);
    numCheck('G-09 阶2 c ≈ 3', tag, coefOf(o2, 'c'), 3, 9e-6);
    numCheck('G-09 阶2 d ≈ 0', tag, coefOf(o2, 'd'), 0, 9e-6);
    numCheck('G-09 阶2 e ≈ 0', tag, coefOf(o2, 'e'), 0, 9e-6);
    numCheck('G-09 阶2 f ≈ 0', tag, coefOf(o2, 'f'), 0, 9e-6);
    eqCheck(
      'G-09 阶2 expression（DATA.md §8.3 规范式：每项都写，含零系数项）',
      tag,
      o2.expression,
      'z = 1 + 2*x + 3*y + 0*x^2 + 0*x*y + 0*y^2',
    );
    notesContainCheck('G-09 阶2 notes 含投影截面提示（y0 = 中位数 = 1）', tag, o2, '投影维度：y = 1 截面');
    sampleCheck('G-09 阶2', o2, 3, 1, 10, 9e-6);
    sampleCheck('G-09 阶2', o2, 0.5, 0.5, 3.5, 9e-6);
  }

  // 全候选一览（供肉眼：阶 1 靠 paramCount 更小在 T2.10 排序胜出，此处只产候选不排序）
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
// 二、no-third-dimension（kind 门槛优先于点数判定）
// ============================================================
console.log('\n二、no-third-dimension（kind 非 real3）:');

// 同一批几何坐标但 kind='real2' 的 8 点（x,y 同 G-09，无 z）
{
  const pts: RawPoint[] = G9_GEO.map(([x, y], i) => real2(`nr2-${i}`, x, y));
  let ok = false;
  let detail = '';
  try {
    const cands = solveMultivariate(mkCtx(9), pts);
    const c0 = at(cands, 0);
    ok =
      cands.length === 1 &&
      c0?.applicable === false &&
      c0?.skipReason === 'no-third-dimension' &&
      c0?.key === 'multivariate:0';
    detail = `实得 length=${cands.length}, key=${String(c0?.key)}, applicable=${String(c0?.applicable)}, skipReason=${String(c0?.skipReason)}（期望 1 条 / multivariate:0 / false / no-third-dimension）`;
  } catch (e) {
    detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
  }
  report('no-third-dimension kind=real2 8 点', ok, detail);
}

// kind='complex' 的 5 点（z=1+0i,0+1i,1+1i,2+0i,0+2i，w=z）→ 同样 no-third-dimension
{
  const geo: readonly [number, number][] = [
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 0],
    [0, 2],
  ];
  const pts: RawPoint[] = geo.map(([x, y], i) => complexPt(`ncx-${i}`, x, y));
  let ok = false;
  let detail = '';
  try {
    const cands = solveMultivariate(mkCtx(2), pts);
    const c0 = at(cands, 0);
    ok =
      cands.length === 1 &&
      c0?.applicable === false &&
      c0?.skipReason === 'no-third-dimension' &&
      c0?.key === 'multivariate:0';
    detail = `实得 length=${cands.length}, key=${String(c0?.key)}, applicable=${String(c0?.applicable)}, skipReason=${String(c0?.skipReason)}（期望 1 条 / multivariate:0 / false / no-third-dimension）`;
  } catch (e) {
    detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
  }
  report('no-third-dimension kind=complex 5 点（w=z）', ok, detail);
}

// kind='real3' 但 n=3 → points-insufficient（对照：kind 门槛通过后点数才判定，阶 1/阶 2 两条记录）
{
  const pts: RawPoint[] = [real3('n3a', 0, 0, 1), real3('n3b', 1, 0, 3), real3('n3c', 0, 1, 4)];
  let ok = false;
  let detail = '';
  try {
    const cands = solveMultivariate(mkCtx(9), pts);
    const c0 = at(cands, 0);
    const c1 = at(cands, 1);
    ok =
      cands.length === 2 &&
      c0?.applicable === false &&
      c0?.skipReason === 'points-insufficient' &&
      c0?.key === 'multivariate:1' &&
      c1?.applicable === false &&
      c1?.skipReason === 'points-insufficient' &&
      c1?.key === 'multivariate:2';
    detail = `实得 length=${cands.length}, [key/applicable/skipReason]=[${cands
      .map((c) => `${c.key}/${String(c.applicable)}/${String(c.skipReason)}`)
      .join(', ')}]（期望 2 条 / multivariate:1、multivariate:2 / false / points-insufficient）`;
  } catch (e) {
    detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
  }
  report('kind=real3 但 n=3 → points-insufficient', ok, detail);
}

// ============================================================
// 三、B-01 / B-09 点数不足（TEST.md §4）
// ============================================================
console.log('\n三、B-01 / B-09 点数不足:');

// B-09：n=1..3（kind='real3'）→ points-insufficient
{
  const groups: [number, RawPoint[]][] = [
    [1, [real3('b9a', 3, 7, 5)]],
    [
      2,
      [
        real3('b9a', 0, 0, 1),
        real3('b9b', 1, 1, 6),
      ],
    ],
    [
      3,
      [
        real3('b9a', 0, 0, 1),
        real3('b9b', 1, 0, 3),
        real3('b9c', 0, 1, 4),
      ],
    ],
  ];
  for (const [nCount, pts] of groups) {
    let ok = false;
    let detail = '';
    try {
      const cands = solveMultivariate(mkCtx(9), pts);
      const c0 = at(cands, 0);
      const c1 = at(cands, 1);
      ok =
        cands.length === 2 &&
        c0?.key === 'multivariate:1' &&
        c0?.applicable === false &&
        c0?.skipReason === 'points-insufficient' &&
        c1?.key === 'multivariate:2' &&
        c1?.applicable === false &&
        c1?.skipReason === 'points-insufficient';
      detail = `实得 length=${cands.length}, skipReason=[${cands.map((c) => String(c.skipReason)).join(', ')}]（期望 2 条均 points-insufficient）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report(`B-09 n=${nCount}（real3）`, ok, detail);
  }

  // B-01 关联：单点 (3,7,5)（real3）→ 阶 1/阶 2 均 points-insufficient（两条记录）
  {
    const cands = solveMultivariate(mkCtx(9), [real3('b01', 3, 7, 5)]);
    const c0 = at(cands, 0);
    const c1 = at(cands, 1);
    eqCheck('B-01 候选数（阶 1/阶 2 两条记录）', 'B-01 单点 (3,7,5)', cands.length, 2);
    eqCheck('B-01 阶1 applicable', 'B-01 单点 (3,7,5)', c0?.applicable, false);
    eqCheck('B-01 阶1 skipReason', 'B-01 单点 (3,7,5)', c0?.skipReason, 'points-insufficient');
    eqCheck('B-01 阶1 key/paramCount', 'B-01 单点 (3,7,5)', `${String(c0?.key)}/${String(c0?.paramCount)}`, 'multivariate:1/3');
    eqCheck('B-01 阶2 applicable', 'B-01 单点 (3,7,5)', c1?.applicable, false);
    eqCheck('B-01 阶2 skipReason', 'B-01 单点 (3,7,5)', c1?.skipReason, 'points-insufficient');
    eqCheck('B-01 阶2 key/paramCount', 'B-01 单点 (3,7,5)', `${String(c1?.key)}/${String(c1?.paramCount)}`, 'multivariate:2/6');
  }

  // B-09 对照：n=4 可解（z = x 的 4 点）→ 阶 1 正常解出（a≈0、b≈1、c≈0）
  {
    const pts: RawPoint[] = [
      real3('b9c-0', 0, 0, 0),
      real3('b9c-1', 1, 0, 1),
      real3('b9c-2', 0, 1, 0),
      real3('b9c-3', 1, 1, 1),
    ];
    const ctx = mkCtx(1); // scaleZ = max(1, max|z|) = 1 → ε = 1e-6
    const tag = 'B-09 对照 n=4 z=x';
    const cands = solveMultivariate(ctx, pts);
    eqCheck('B-09 对照 候选数', tag, cands.length, 2);
    const o1 = at(cands, 0);
    if (o1) {
      eqCheck('B-09 对照 阶1 applicable', tag, o1.applicable, true);
      eqCheck('B-09 对照 阶1 confidence', tag, o1.confidence, FIT_CONFIDENCE.EXACT);
      eqCheck('B-09 对照 阶1 redundant（n=4 ≥ 3+1）', tag, o1.redundant, false);
      numCheck('B-09 对照 阶1 a ≈ 0', tag, coefOf(o1, 'a'), 0, 1e-6);
      numCheck('B-09 对照 阶1 b ≈ 1', tag, coefOf(o1, 'b'), 1, 1e-6);
      numCheck('B-09 对照 阶1 c ≈ 0', tag, coefOf(o1, 'c'), 0, 1e-6);
      // n=4 ≠ paramCount=3 → 不追加插值提示（多元最低点数 4，阶 1 恒达不到 n === paramCount）
      {
        const has = o1.notes.some((s) => s.includes('点数等于参数数')) ? '含' : '不含';
        eqCheck('B-09 对照 阶1 notes 不含插值提示（n=4 ≠ paramCount=3）', tag, has, '不含');
      }
      notesContainCheck('B-09 对照 阶1 notes 含投影截面提示（y 中位数 = 0.5）', tag, o1, '投影维度：y = 0.5 截面');
      sampleCheck('B-09 对照 阶1', o1, 2, 3, 2, 1e-6);
      sampleCheck('B-09 对照 阶1', o1, 5, 7, 5, 1e-6);
    }
    const o2 = at(cands, 1);
    if (o2) {
      // 阶 2 paramCount=6 > n=4：欠定 → QR（m < n）判 singular → applicable=false（打印供肉眼）
      eqCheck('B-09 对照 阶2 applicable（n=4 < 6 欠定）', tag, o2.applicable, false);
      eqCheck('B-09 对照 阶2 skipReason', tag, o2.skipReason, 'singular');
      eqCheck('B-09 对照 阶2 redundant（4 < 6+1）', tag, o2.redundant, true);
      console.log(
        `    打印：阶2 实得 applicable=${String(o2.applicable)}, skipReason=${String(o2.skipReason)}（n=4 < paramCount=6 欠定 → singular，供肉眼）`,
      );
    }
  }

  // B-09 对照补充：n=6、z = x 的 6 点 → 阶 2 paramCount=6 = n → 插值提示 + redundant=true（6 < 6+1）
  {
    const pts: RawPoint[] = [
      real3('b9d-0', 0, 0, 0),
      real3('b9d-1', 1, 0, 1),
      real3('b9d-2', 0, 1, 0),
      real3('b9d-3', 1, 1, 1),
      real3('b9d-4', 2, 0, 2),
      real3('b9d-5', 0, 2, 0),
    ];
    const ctx = mkCtx(1);
    const tag = 'B-09 对照补充 n=6 z=x 阶2';
    const cands = solveMultivariate(ctx, pts);
    const o2 = at(cands, 1);
    if (o2) {
      eqCheck('B-09 对照补充 阶2 key', tag, o2.key, 'multivariate:2');
      eqCheck('B-09 对照补充 阶2 applicable（n=6 = paramCount=6 恰定）', tag, o2.applicable, true);
      eqCheck('B-09 对照补充 阶2 confidence（插值，残差 0）', tag, o2.confidence, FIT_CONFIDENCE.EXACT);
      eqCheck('B-09 对照补充 阶2 redundant（6 < 6+1）', tag, o2.redundant, true);
      notesContainCheck('B-09 对照补充 阶2 notes 含插值提示（n === paramCount）', tag, o2, '点数等于参数数，结果为插值，外推不可靠');
      numCheck('B-09 对照补充 阶2 a ≈ 0', tag, coefOf(o2, 'a'), 0, 1e-6);
      numCheck('B-09 对照补充 阶2 b ≈ 1', tag, coefOf(o2, 'b'), 1, 1e-6);
      numCheck('B-09 对照补充 阶2 c ≈ 0', tag, coefOf(o2, 'c'), 0, 1e-6);
      numCheck('B-09 对照补充 阶2 d ≈ 0', tag, coefOf(o2, 'd'), 0, 1e-6);
      numCheck('B-09 对照补充 阶2 e ≈ 0', tag, coefOf(o2, 'e'), 0, 1e-6);
      numCheck('B-09 对照补充 阶2 f ≈ 0', tag, coefOf(o2, 'f'), 0, 1e-6);
      sampleCheck('B-09 对照补充 阶2', o2, 3, 0, 3, 1e-6);
      sampleCheck('B-09 对照补充 阶2', o2, 0.5, 0.5, 0.5, 1e-6);
    }
  }
}

// ============================================================
// 四、异常防御段（solver 不抛错：n=0、含 NaN z 分量、含 NaN x 分量）
// ============================================================
console.log('\n四、异常防御段（solver 不抛错）:');
{
  const ctx = mkCtx(9);
  // n=0（real3 语境的空数组）→ 不抛错、applicable=false、points-insufficient
  {
    const empty: RawPoint[] = [];
    let ok = false;
    let detail = '';
    try {
      const cands = solveMultivariate(ctx, empty);
      const c0 = at(cands, 0);
      ok =
        cands.length === 2 &&
        c0?.applicable === false &&
        c0?.skipReason === 'points-insufficient';
      detail = `实得 length=${cands.length}, applicable=${String(c0?.applicable)}, skipReason=${String(c0?.skipReason)}（期望不抛错 + 2 条均 false/points-insufficient）`;
    } catch (e) {
      detail = `抛错 ${e instanceof Error ? e.message : String(e)}（期望不抛错）`;
    }
    report('异常防御 n=0 multivariate', ok, detail);
  }
  // 8 点含 NaN z 分量 → 不抛错、applicable=false、degenerate
  {
    const pts: RawPoint[] = G9_GEO.map(([x, y, z], i) => real3(`nz-${i}`, x, y, i === 3 ? Number.NaN : z));
    let ok = false;
    let detail = '';
    try {
      const cands = solveMultivariate(ctx, pts);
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
    report('异常防御 含 NaN z 分量 multivariate（n=8）', ok, detail);
  }
  // 8 点含 NaN x 分量 → 不抛错、applicable=false、degenerate
  {
    const pts: RawPoint[] = G9_GEO.map(([x, y, z], i) => real3(`nx-${i}`, i === 0 ? Number.NaN : x, y, z));
    let ok = false;
    let detail = '';
    try {
      const cands = solveMultivariate(ctx, pts);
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
    report('异常防御 含 NaN x 分量 multivariate（n=8）', ok, detail);
  }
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
