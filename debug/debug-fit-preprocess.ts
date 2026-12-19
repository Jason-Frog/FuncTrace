// debug/debug-fit-preprocess.ts — T2.1 预处理 + 指标验收脚本
//（CONTRACT.md §6 debug 契约 / TEST.md B-02c…B-06、§6 随机自洽 debug-fit-preprocess.ts 行）
// 无参数，用例与期望值内置；ε 写死在用例里；仅本脚本允许 Math.random（core 不允许）。
// 注：B-03/B-04 的 solver 层断言（status / meta.type / candidates 十条）属 T2.3/T2.10，本脚本只验 preprocess 层可观测结果。
import { FIT_CONFIDENCE, FIT_THRESHOLDS, FIT_TYPE, POINT_KIND } from '../src/core/appMeta';
import { AppError, ERROR_CODE } from '../src/core/errors';
import { preprocess, scaleFor } from '../src/core/fit/preprocess';
import { computeMetrics } from '../src/core/fit/metrics';
import type { FitType, Preprocessed, RawPoint } from '../src/core/fit/types';

console.log('=== debug-fit-preprocess ===');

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

/** 数值断言（相对容差，C-11） */
function numCheckRel(name: string, input: string, actual: number, expected: number, relEps: number): void {
  const diff = Math.abs(actual - expected);
  const ok = diff <= relEps * Math.max(1, Math.abs(expected));
  report(name, ok, `输入 ${input} 实得 ${actual}（期望 ${expected}，|差| = ${diff.toExponential(3)}，相对 ε = ${relEps}）`);
}

/** 异常断言：AppError + code + 消息子串双校验 */
function errCheck(name: string, input: string, expectedCode: string, msgSub: string, fn: () => void): void {
  let thrown: unknown;
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    thrown = e;
  }
  if (!threw) {
    report(name, false, `输入 ${input} 未抛错（期望 AppError, code=${expectedCode}，消息含 '${msgSub}'）`);
    return;
  }
  const appErr = thrown instanceof AppError ? thrown : null;
  const isApp = appErr !== null;
  const code = isApp ? appErr.code : '(非 AppError)';
  const msg = thrown instanceof Error ? thrown.message : String(thrown);
  const ok = isApp && code === expectedCode && msg.includes(msgSub);
  report(name, ok, `输入 ${input} 实得 AppError(code=${code}, msg='${msg}')（期望 code=${expectedCode} 且消息含 '${msgSub}'）`);
}

/** noUncheckedIndexedAccess 安全取元素 */
function at<T>(arr: readonly T[], i: number): T | undefined {
  return arr[i];
}

/** 越过类型系统喂脏数据给 preprocess（防御分支验证；不用 as any） */
function pp(points: unknown): Preprocessed {
  return preprocess(points as readonly RawPoint[]);
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

// ============================================================
// 一、手工用例（B-02c 尺度 + B-03/B-04/B-05/B-06 preprocess 层 + 排序全序）
// ============================================================
console.log('\n一、手工用例（B-02c 尺度 + B-03/B-04/B-05/B-06 preprocess 层 + 排序全序）:');

// --- B-02c（契约 C-18）：real3 点集 (0,0,1),(1,0,3),(0,1,4),(1,1,6) ---
// 手算：max|x| = 1 → scaleX = 1；max|y| = 0 → scaleY = 1；max|z| = 6 → scaleZ = 6；非 complex → scaleW = 1
const real3Pts: RawPoint[] = [
  { id: 'r1', kind: POINT_KIND.REAL3, x: 0, y: 0, z: 1 },
  { id: 'r2', kind: POINT_KIND.REAL3, x: 1, y: 0, z: 3 },
  { id: 'r3', kind: POINT_KIND.REAL3, x: 0, y: 1, z: 4 },
  { id: 'r4', kind: POINT_KIND.REAL3, x: 1, y: 1, z: 6 },
];
const pR3 = preprocess(real3Pts);
{
  const tag = 'real3 点集 (0,0,1),(1,0,3),(0,1,4),(1,1,6)';
  eqCheck('B-02c real3 scaleX = max(1, max|x|)', tag, pR3.scaleX, 1);
  eqCheck('B-02c real3 scaleY = max(1, max|y|)', tag, pR3.scaleY, 1);
  eqCheck('B-02c real3 scaleZ = max(1, max|z|)', tag, pR3.scaleZ, 6);
  eqCheck('B-02c real3 scaleW（非 complex 恒 1）', tag, pR3.scaleW, 1);
  eqCheck('B-02c real3 cx = mean(x) = 0.5', tag, pR3.cx, 0.5);
  eqCheck('B-02c real3 sx = max|x − cx| = 0.5', tag, pR3.sx, 0.5);
  eqCheck("B-02c ('scale' in p) === false", tag, 'scale' in pR3, false);
  eqCheck("B-02c ('epsilon' in p) === false", tag, 'epsilon' in pR3, false);
  const yGroupTypes: FitType[] = [
    FIT_TYPE.CONSTANT,
    FIT_TYPE.LINEAR,
    FIT_TYPE.QUADRATIC,
    FIT_TYPE.CUBIC,
    FIT_TYPE.ELEMENTARY,
    FIT_TYPE.FOURIER,
  ];
  for (const t of yGroupTypes) {
    eqCheck(`B-02c scaleFor('${t}') = scaleY（real3）`, tag, scaleFor(t, pR3), 1);
  }
  eqCheck(`B-02c scaleFor('${FIT_TYPE.INVERSE}') = scaleX（real3）`, tag, scaleFor(FIT_TYPE.INVERSE, pR3), 1);
  eqCheck(`B-02c scaleFor('${FIT_TYPE.IMPLICIT}') = max(scaleX, scaleY)（real3）`, tag, scaleFor(FIT_TYPE.IMPLICIT, pR3), 1);
  eqCheck(`B-02c scaleFor('${FIT_TYPE.MULTIVARIATE}') = scaleZ（real3）`, tag, scaleFor(FIT_TYPE.MULTIVARIATE, pR3), 6);
  eqCheck(`B-02c scaleFor('${FIT_TYPE.COMPLEX}') = scaleW（real3）`, tag, scaleFor(FIT_TYPE.COMPLEX, pR3), 1);
}

// --- B-02c：complex 点集 z = 1+0i, 0+1i, 1+1i, 2+0i，w = z ---
// 手算：max|x| = 2 → scaleX = 2；max|y| = 1 → scaleY = 1；非 real3 → scaleZ = 1；max(|wRe|,|wIm|) = 2 → scaleW = 2
const cplxPts: RawPoint[] = [
  { id: 'z1', kind: POINT_KIND.COMPLEX, x: 1, y: 0, wRe: 1, wIm: 0 },
  { id: 'z2', kind: POINT_KIND.COMPLEX, x: 0, y: 1, wRe: 0, wIm: 1 },
  { id: 'z3', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 1, wIm: 1 },
  { id: 'z4', kind: POINT_KIND.COMPLEX, x: 2, y: 0, wRe: 2, wIm: 0 },
];
const pCplx = preprocess(cplxPts);
{
  const tag = 'complex 点集 z=1+0i,0+1i,1+1i,2+0i，w=z';
  eqCheck('B-02c complex scaleX = max(1, max|x|)', tag, pCplx.scaleX, 2);
  eqCheck('B-02c complex scaleY = max(1, max|y|)', tag, pCplx.scaleY, 1);
  eqCheck('B-02c complex scaleZ（非 real3 恒 1）', tag, pCplx.scaleZ, 1);
  eqCheck('B-02c complex scaleW = max(1, max(|wRe|,|wIm|))', tag, pCplx.scaleW, 2);
  eqCheck('B-02c complex cx = mean(x) = 1', tag, pCplx.cx, 1);
  eqCheck('B-02c complex sx = max|x − cx| = 1', tag, pCplx.sx, 1);
  eqCheck("B-02c ('scale' in p) === false", tag, 'scale' in pCplx, false);
  eqCheck("B-02c ('epsilon' in p) === false", tag, 'epsilon' in pCplx, false);
  const yGroupTypes: FitType[] = [
    FIT_TYPE.CONSTANT,
    FIT_TYPE.LINEAR,
    FIT_TYPE.QUADRATIC,
    FIT_TYPE.CUBIC,
    FIT_TYPE.ELEMENTARY,
    FIT_TYPE.FOURIER,
  ];
  for (const t of yGroupTypes) {
    eqCheck(`B-02c scaleFor('${t}') = scaleY（complex）`, tag, scaleFor(t, pCplx), 1);
  }
  eqCheck(`B-02c scaleFor('${FIT_TYPE.INVERSE}') = scaleX（complex）`, tag, scaleFor(FIT_TYPE.INVERSE, pCplx), 2);
  eqCheck(`B-02c scaleFor('${FIT_TYPE.IMPLICIT}') = max(scaleX, scaleY)（complex）`, tag, scaleFor(FIT_TYPE.IMPLICIT, pCplx), 2);
  eqCheck(`B-02c scaleFor('${FIT_TYPE.MULTIVARIATE}') = scaleZ（complex）`, tag, scaleFor(FIT_TYPE.MULTIVARIATE, pCplx), 1);
  eqCheck(`B-02c scaleFor('${FIT_TYPE.COMPLEX}') = scaleW（complex）`, tag, scaleFor(FIT_TYPE.COMPLEX, pCplx), 2);
}

// --- B-03 preprocess 层：含重复点 (1,2),(1,2),(2,4) ---
// 注：solver 层断言（一次候选 confidence='exact'/redundant=false/status='ok'/meta.type='linear' 等）属 T2.3/T2.10。
{
  const dupPts: RawPoint[] = [real2('p1', 1, 2), real2('p2', 1, 2), real2('p3', 2, 4)];
  const pDup = preprocess(dupPts);
  eqCheck('B-03 duplicates 长度', '(1,2),(1,2),(2,4)', pDup.duplicates.length, 1);
  eqCheck('B-03 被弃 id = p2（保留首次出现）', '(1,2),(1,2),(2,4)', at(pDup.duplicates, 0) ?? '(空)', 'p2');
  eqCheck('B-03 去重后 n = 2', '(1,2),(1,2),(2,4)', pDup.n, 2);
  eqCheck('B-03 去重后 points 长度 = n', '(1,2),(1,2),(2,4)', pDup.points.length, 2);
  eqCheck('B-03 dropped 恒空（全为有限值）', '(1,2),(1,2),(2,4)', pDup.dropped.length, 0);
  console.log('    注：B-03 的 solver 层断言（status / meta.type / candidates）属 T2.3/T2.10，本脚本只验 preprocess 层。');
}

// --- B-04 preprocess 层：空数组 [] ---
// 口径写死：空集无分量，四尺度公式 max(1, max|·|) 对空集自然为 1；xMin=xMax=yMin=yMax=0、cx=0（无点可平均，sx 随之为 0）；kind 记 real2。
// 注：solver 层断言（status='failed'、reason='empty-points'、candidates 十条）属 T2.3/T2.10。
{
  const pEmpty = preprocess([]);
  eqCheck('B-04 空数组 n = 0', '[]', pEmpty.n, 0);
  eqCheck('B-04 空数组 points 长度 = 0', '[]', pEmpty.points.length, 0);
  eqCheck('B-04 空数组 scaleX = 1（公式 max(1,max|·|) 对空集的自然结果）', '[]', pEmpty.scaleX, 1);
  eqCheck('B-04 空数组 scaleY = 1', '[]', pEmpty.scaleY, 1);
  eqCheck('B-04 空数组 scaleZ = 1', '[]', pEmpty.scaleZ, 1);
  eqCheck('B-04 空数组 scaleW = 1', '[]', pEmpty.scaleW, 1);
  eqCheck('B-04 空数组 xRange = 0', '[]', pEmpty.xRange, 0);
  eqCheck('B-04 空数组 yRange = 0', '[]', pEmpty.yRange, 0);
  eqCheck('B-04 空数组 cx = 0（无点可平均，口径写死）', '[]', pEmpty.cx, 0);
  eqCheck('B-04 空数组 sx = 0', '[]', pEmpty.sx, 0);
  eqCheck('B-04 空数组 dropped 长度 = 0', '[]', pEmpty.dropped.length, 0);
  eqCheck('B-04 空数组 duplicates 长度 = 0', '[]', pEmpty.duplicates.length, 0);
  console.log('    注：B-04 的 solver 层断言（status / reason / candidates 十条）属 T2.3/T2.10，本脚本只验 preprocess 层。');
}

// --- B-05 preprocess 层：含非有限值 (1,2),(2,NaN),(3,6) → dropped 长度 1、n=2、不抛错 ---
{
  const nanPts: RawPoint[] = [real2('p1', 1, 2), real2('p2', 2, Number.NaN), real2('p3', 3, 6)];
  const pNan = preprocess(nanPts);
  eqCheck('B-05 dropped 长度', '(1,2),(2,NaN),(3,6)', pNan.dropped.length, 1);
  eqCheck('B-05 dropped[0].id = p2', '(1,2),(2,NaN),(3,6)', at(pNan.dropped, 0)?.id ?? '(空)', 'p2');
  eqCheck('B-05 dropped[0].reason = non-finite', '(1,2),(2,NaN),(3,6)', at(pNan.dropped, 0)?.reason ?? '(空)', 'non-finite');
  eqCheck('B-05 n = 2', '(1,2),(2,NaN),(3,6)', pNan.n, 2);
  eqCheck('B-05 不抛错（正常返回）', '(1,2),(2,NaN),(3,6)', pNan.points.length, 2);
}

// --- B-06 preprocess 层：混合 kind（real2 + real3）→ AppError, code=KIND_MIXED, 消息含子串 ---
{
  const mixPts: RawPoint[] = [real2('a', 0, 1), { id: 'b', kind: POINT_KIND.REAL3, x: 1, y: 2, z: 3 }];
  errCheck(
    'B-06 混合 kind real2+real3 抛 AppError(KIND_MIXED)',
    '[real2(0,1), real3(1,2,3)]',
    ERROR_CODE.KIND_MIXED,
    '同一函数内的点必须属于同一数据类型',
    () => preprocess(mixPts),
  );
}

// --- 排序全序手工用例（DATA.md §2.3：x 升序 → y 升序 → id 字典序） ---
{
  const sortPts: RawPoint[] = [real2('c', 1, 9), real2('b', 3, 2), real2('a', 3, 7)];
  const pSort = preprocess(sortPts);
  eqCheck(
    '排序全序：x 升序 → y 升序（c(1,9) → b(3,2) → a(3,7)）',
    "输入序 [c(1,9), b(3,2), a(3,7)]",
    pSort.points
      .map((p) => p.id)
      .join(','),
    'c,b,a',
  );
  const sortRev = preprocess([...sortPts].reverse());
  eqCheck(
    '排序全序：与输入顺序无关（逆序输入同结果）',
    "输入序 [a(3,7), b(3,2), c(1,9)]",
    sortRev.points
      .map((p) => p.id)
      .join(','),
    'c,b,a',
  );
  // id 字典序次键：real3 两点 x、y 相同但 z 不同 → 非重复；z 不参与排序，按 id 定序
  const tiePts: RawPoint[] = [
    { id: 'b', kind: POINT_KIND.REAL3, x: 1, y: 2, z: 5 },
    { id: 'a', kind: POINT_KIND.REAL3, x: 1, y: 2, z: 6 },
    { id: 'c', kind: POINT_KIND.REAL3, x: 0, y: 0, z: 0 },
  ];
  const pTie = preprocess(tiePts);
  eqCheck(
    '排序全序：x、y 相同按 id 字典序（real3 (1,2,5,"b"),(1,2,6,"a") → a 在前，z 不参与）',
    "输入序 [b(1,2,5), a(1,2,6), c(0,0,0)]",
    pTie.points
      .map((p) => p.id)
      .join(','),
    'c,a,b',
  );
  eqCheck('排序全序：x、y 相同 z 不同的两点不被判重复', "输入序 [b(1,2,5), a(1,2,6), c(0,0,0)]", pTie.n, 3);
}

// ============================================================
// 二、统计量对照段（cx / sx 手工算例）
// ============================================================
console.log('\n二、统计量对照（cx / sx 手工算例）:');
{
  const statPts: RawPoint[] = [real2('s1', 0, 0), real2('s2', 1, 3), real2('s3', 2, 6)];
  const pStat = preprocess(statPts);
  // 手算：cx = (0+1+2)/3 = 1；sx = max(|0−1|,|1−1|,|2−1|) = 1；scaleX = max(1,2) = 2；scaleY = max(1,6) = 6
  eqCheck('统计量 cx = (0+1+2)/3 = 1', '(0,0),(1,3),(2,6)', pStat.cx, 1);
  eqCheck('统计量 sx = max(|x−cx|) = 1', '(0,0),(1,3),(2,6)', pStat.sx, 1);
  eqCheck('统计量 scaleX = max(1, max|x|) = 2（与 sx 互不影响）', '(0,0),(1,3),(2,6)', pStat.scaleX, 2);
  eqCheck('统计量 scaleY = max(1, max|y|) = 6', '(0,0),(1,3),(2,6)', pStat.scaleY, 6);
  eqCheck('统计量 xMin/xMax/xRange = 0/2/2', '(0,0),(1,3),(2,6)', `${pStat.xMin},${pStat.xMax},${pStat.xRange}`, '0,2,2');
  eqCheck('统计量 yMin/yMax/yRange = 0/6/6', '(0,0),(1,3),(2,6)', `${pStat.yMin},${pStat.yMax},${pStat.yRange}`, '0,6,6');

  // xRange = 0 → sx = 0（全部 x 相等时 |x − cx| 恒 0；两点 y 不同故非重复）
  const flatPts: RawPoint[] = [real2('f1', 5, 1), real2('f2', 5, 3)];
  const pFlat = preprocess(flatPts);
  eqCheck('统计量 xRange=0 时 cx = 5', '(5,1),(5,3)', pFlat.cx, 5);
  eqCheck('统计量 xRange=0 时 sx = 0（口径写死）', '(5,1),(5,3)', pFlat.sx, 0);
  eqCheck('统计量 xRange=0 时 scaleX = 5（sx 与 scaleX 互不影响）', '(5,1),(5,3)', pFlat.scaleX, 5);
  eqCheck('统计量 xRange=0 时 scaleY = 3', '(5,1),(5,3)', pFlat.scaleY, 3);
}

// ============================================================
// 三、异常用例（预期错误类型 AppError；code + 消息子串双校验）
// ============================================================
console.log('\n三、异常用例（预期错误类型 AppError）:');
errCheck('非数组 null → COORD_INVALID', 'null', ERROR_CODE.COORD_INVALID, '点数组', () => pp(null));
errCheck('非数组 42 → COORD_INVALID', '42', ERROR_CODE.COORD_INVALID, '点数组', () => pp(42));
errCheck("非数组 'abc' → COORD_INVALID", "'abc'", ERROR_CODE.COORD_INVALID, '点数组', () => pp('abc'));
errCheck('非数组 伪数组对象 {length:0} → COORD_INVALID', '{length:0}', ERROR_CODE.COORD_INVALID, '点数组', () => pp({ length: 0 }));
errCheck(
  '混合 kind real2+complex → KIND_MIXED',
  '[real2(0,1), complex(0,1,1,0)]',
  ERROR_CODE.KIND_MIXED,
  '同一函数内的点必须属于同一数据类型',
  () => preprocess([real2('a', 0, 1), { id: 'b', kind: POINT_KIND.COMPLEX, x: 0, y: 1, wRe: 1, wIm: 0 }]),
);
errCheck(
  '混合 kind real3+real2 → KIND_MIXED',
  '[real3(0,0,1), real2(1,2)]',
  ERROR_CODE.KIND_MIXED,
  '同一函数内的点必须属于同一数据类型',
  () => preprocess([{ id: 'a', kind: POINT_KIND.REAL3, x: 0, y: 0, z: 1 }, real2('b', 1, 2)]),
);
// 步骤顺序写死的可观测验证：非有限过滤（②）先于 kind 一致性（③）
{
  const orderPts: RawPoint[] = [real2('a', Number.NaN, 1), { id: 'b', kind: POINT_KIND.REAL3, x: 1, y: 2, z: 3 }];
  const pOrder = preprocess(orderPts);
  eqCheck('步骤顺序：混合 kind 但仅 real2 点含 NaN → 过滤后无混合，不抛错', '[real2(NaN,1), real3(1,2,3)]', pOrder.n, 1);
  eqCheck('步骤顺序：过滤后 kind = real3', '[real2(NaN,1), real3(1,2,3)]', pOrder.kind, POINT_KIND.REAL3);
  eqCheck('步骤顺序：dropped 记 real2 点 a', '[real2(NaN,1), real3(1,2,3)]', at(pOrder.dropped, 0)?.id ?? '(空)', 'a');
}

// ============================================================
// 四、metrics 用例（DATA.md §5 指标定义；残差 r = ŷ − y 由调用方传入）
// ============================================================
console.log('\n四、metrics 用例（DATA.md §5；ε = EPSILON_SCALE × scale）:');
{
  // M1 常规：r=[1,−1], y=[4,6], scale=2 → RMSE=1, nRMSE=0.5, maxRes=1, SS_tot=2 → R²=0；0.5 > 0.05 → 淘汰(null)
  const m1 = computeMetrics([1, -1], [4, 6], 2);
  eqCheck('M1 RMSE = sqrt((1+1)/2) = 1', 'r=[1,-1], y=[4,6], scale=2', m1.rmse, 1);
  eqCheck('M1 nRMSE = 1/2 = 0.5', 'r=[1,-1], y=[4,6], scale=2', m1.nrmse, 0.5);
  eqCheck('M1 maxResidual = max|r| = 1', 'r=[1,-1], y=[4,6], scale=2', m1.maxResidual, 1);
  eqCheck('M1 R² = 1 − SS_res/SS_tot = 1 − 2/2 = 0', 'r=[1,-1], y=[4,6], scale=2', m1.r2, 0);
  eqCheck('M1 nRMSE 0.5 > 0.05 → confidence = null（淘汰）', 'r=[1,-1], y=[4,6], scale=2', m1.confidence, null);

  // M2 SS_tot = 0 且全部残差为 0 → R² = 1；maxRes = 0 ≤ ε → exact
  const m2 = computeMetrics([0, 0], [5, 5], 1);
  eqCheck('M2 RMSE = 0', 'r=[0,0], y=[5,5], scale=1', m2.rmse, 0);
  eqCheck('M2 maxResidual = 0 ≤ ε → exact', 'r=[0,0], y=[5,5], scale=1', m2.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('M2 SS_tot=0 且残差全 0 → R² = 1', 'r=[0,0], y=[5,5], scale=1', m2.r2, 1);
  eqCheck('M2 nRMSE 记 0', 'r=[0,0], y=[5,5], scale=1', m2.nrmse, 0);

  // M3 SS_tot = 0 且残差非零 → R² = 0；nRMSE = 0.1 > 0.05 → 淘汰
  const m3 = computeMetrics([1, -1], [5, 5], 10);
  eqCheck('M3 SS_tot=0 且残差非零 → R² = 0', 'r=[1,-1], y=[5,5], scale=10', m3.r2, 0);
  eqCheck('M3 RMSE = 1, nRMSE = 0.1', 'r=[1,-1], y=[5,5], scale=10', m3.nrmse, 0.1);
  eqCheck('M3 nRMSE 0.1 > 0.05 → confidence = null', 'r=[1,-1], y=[5,5], scale=10', m3.confidence, null);

  // M4 精确通过：maxRes = 1e-5 ≤ ε = 1e-6 × 100 = 1e-4 → exact 且 nrmse 记 0（构造性残差避开浮点误判）
  const m4 = computeMetrics([1e-5, 0], [0, 1], 100);
  eqCheck('M4 maxRes 1e-5 ≤ ε=1e-4 → exact', 'r=[1e-5,0], y=[0,1], scale=100', m4.confidence, FIT_CONFIDENCE.EXACT);
  eqCheck('M4 exact 时 nrmse === 0（记 0，非 rmse/scale）', 'r=[1e-5,0], y=[0,1], scale=100', m4.nrmse, 0);

  // M5 阈值恰等 0.01：rmse=1（构造 r=[1]），scale=100 → nRMSE = 1/100 === ACCEPT_NRMSE → accepted
  const m5 = computeMetrics([1], [5], 100);
  eqCheck('M5 nRMSE = 1/100 === 0.01（ACCEPT_NRMSE 边界恰等）', 'r=[1], y=[5], scale=100', m5.nrmse, FIT_THRESHOLDS.ACCEPT_NRMSE);
  eqCheck('M5 恰等 0.01 → accepted（≤ 判定）', 'r=[1], y=[5], scale=100', m5.confidence, FIT_CONFIDENCE.ACCEPTED);

  // M6 阈值恰等 0.05：scale=20 → nRMSE = 1/20 === FAIL_NRMSE → low（不淘汰）
  const m6 = computeMetrics([1], [5], 20);
  eqCheck('M6 nRMSE = 1/20 === 0.05（FAIL_NRMSE 边界恰等）', 'r=[1], y=[5], scale=20', m6.nrmse, FIT_THRESHOLDS.FAIL_NRMSE);
  eqCheck('M6 恰等 0.05 → low（≤ 判定，不淘汰）', 'r=[1], y=[5], scale=20', m6.confidence, FIT_CONFIDENCE.LOW);

  // M7 略超 0.01：rmse=1（r=[1,−1]），scale=99.9 → nRMSE = 1/99.9 ≈ 0.01001 → low（非 accepted）
  const m7 = computeMetrics([1, -1], [5, 6], 99.9);
  eqCheck('M7 nRMSE = 1/99.9（略超 0.01，构造性避开浮点误判）', 'r=[1,-1], y=[5,6], scale=99.9', m7.nrmse, 1 / 99.9);
  eqCheck('M7 略超 0.01 → low', 'r=[1,-1], y=[5,6], scale=99.9', m7.confidence, FIT_CONFIDENCE.LOW);

  // M8 略超 0.05：scale=19.9 → nRMSE = 1/19.9 ≈ 0.05025 → 淘汰(null)
  const m8 = computeMetrics([1, -1], [5, 6], 19.9);
  eqCheck('M8 nRMSE = 1/19.9（略超 0.05）', 'r=[1,-1], y=[5,6], scale=19.9', m8.nrmse, 1 / 19.9);
  eqCheck('M8 略超 0.05 → confidence = null（淘汰）', 'r=[1,-1], y=[5,6], scale=19.9', m8.confidence, null);

  // M9 R² 常规：y=[1,3,5], r=[0.5,−0.5,0], scale=10 → SS_res=0.5, ȳ=3, SS_tot=8 → R²=0.9375；RMSE=sqrt(1/6)≈0.4082 → nRMSE≈0.0408 → low
  const m9 = computeMetrics([0.5, -0.5, 0], [1, 3, 5], 10);
  numCheckRel('M9 R² = 1 − 0.5/8 = 0.9375', 'r=[0.5,-0.5,0], y=[1,3,5], scale=10', m9.r2, 0.9375, 1e-12);
  numCheckRel('M9 RMSE = sqrt(1/6)', 'r=[0.5,-0.5,0], y=[1,3,5], scale=10', m9.rmse, Math.sqrt(1 / 6), 1e-12);
  eqCheck('M9 maxResidual = 0.5', 'r=[0.5,-0.5,0], y=[1,3,5], scale=10', m9.maxResidual, 0.5);
  eqCheck('M9 nRMSE ≈ 0.0408 ∈ (0.01, 0.05] → low', 'r=[0.5,-0.5,0], y=[1,3,5], scale=10', m9.confidence, FIT_CONFIDENCE.LOW);

  // M10 空残差数组（口径写死：n=0 → {0, 0, 0, R²=1, 'exact'}，真空精确）
  const m10 = computeMetrics([], [], 1);
  eqCheck('M10 空残差 rmse = 0（口径写死）', 'r=[], y=[], scale=1', m10.rmse, 0);
  eqCheck('M10 空残差 nrmse = 0', 'r=[], y=[], scale=1', m10.nrmse, 0);
  eqCheck('M10 空残差 maxResidual = 0', 'r=[], y=[], scale=1', m10.maxResidual, 0);
  eqCheck('M10 空残差 R² = 1', 'r=[], y=[], scale=1', m10.r2, 1);
  eqCheck('M10 空残差 confidence = exact', 'r=[], y=[], scale=1', m10.confidence, FIT_CONFIDENCE.EXACT);

  // M11 低于 0.01：scale=101 → nRMSE = 1/101 ≈ 0.0099 → accepted
  const m11 = computeMetrics([1], [5], 101);
  eqCheck('M11 nRMSE = 1/101 ≈ 0.0099 < 0.01', 'r=[1], y=[5], scale=101', m11.nrmse, 1 / 101);
  eqCheck('M11 < 0.01 → accepted', 'r=[1], y=[5], scale=101', m11.confidence, FIT_CONFIDENCE.ACCEPTED);

  // metrics 异常（口径写死：入参防御 → AppError(COORD_INVALID)）
  errCheck('metrics 残差/y 长度不一致', 'r=[1], y=[1,2], scale=1', ERROR_CODE.COORD_INVALID, '长度必须一致', () =>
    computeMetrics([1], [1, 2], 1),
  );
  errCheck('metrics 残差含 NaN', 'r=[NaN], y=[1], scale=1', ERROR_CODE.COORD_INVALID, '残差必须全部有限', () =>
    computeMetrics([Number.NaN], [1], 1),
  );
  errCheck('metrics y 含 Infinity', 'r=[1], y=[Infinity], scale=1', ERROR_CODE.COORD_INVALID, 'y 值必须全部有限', () =>
    computeMetrics([1], [Number.POSITIVE_INFINITY], 1),
  );
  errCheck('metrics scale=0', 'r=[1], y=[1], scale=0', ERROR_CODE.COORD_INVALID, 'scale 必须为正有限数', () =>
    computeMetrics([1], [1], 0),
  );
  errCheck('metrics scale=NaN', 'r=[1], y=[1], scale=NaN', ERROR_CODE.COORD_INVALID, 'scale 必须为正有限数', () =>
    computeMetrics([1], [1], Number.NaN),
  );
}

// ============================================================
// 五、退化与边界
// ============================================================
console.log('\n五、退化与边界:');
{
  // 单点 (3,7)：cx=3、sx=0、xRange=0、scaleX=3、scaleY=7
  const pSingle = preprocess([real2('s', 3, 7)]);
  eqCheck('单点 (3,7) n = 1', '[(3,7)]', pSingle.n, 1);
  eqCheck('单点 (3,7) kind = real2', '[(3,7)]', pSingle.kind, POINT_KIND.REAL2);
  eqCheck('单点 (3,7) cx = 3, sx = 0, xRange = 0', '[(3,7)]', `${pSingle.cx},${pSingle.sx},${pSingle.xRange}`, '3,0,0');
  eqCheck('单点 (3,7) scaleX = 3, scaleY = 7', '[(3,7)]', `${pSingle.scaleX},${pSingle.scaleY}`, '3,7');
  eqCheck('单点 (3,7) dropped / duplicates 恒空', '[(3,7)]', `${pSingle.dropped.length},${pSingle.duplicates.length}`, '0,0');

  // 全 NaN：两点均被过滤 → dropped 2、n=0、duplicates 0（过滤先于去重）
  const allNaN = preprocess([real2('a', Number.NaN, Number.NaN), real2('b', Number.NaN, Number.NaN)]);
  eqCheck('全 NaN dropped 长度 = 2', '[(NaN,NaN),(NaN,NaN)]', allNaN.dropped.length, 2);
  eqCheck('全 NaN n = 0', '[(NaN,NaN),(NaN,NaN)]', allNaN.n, 0);
  eqCheck('全 NaN duplicates 长度 = 0（过滤先于去重）', '[(NaN,NaN),(NaN,NaN)]', allNaN.duplicates.length, 0);
  eqCheck('全 NaN 尺度全为 1', '[(NaN,NaN),(NaN,NaN)]', `${allNaN.scaleX},${allNaN.scaleY},${allNaN.scaleZ},${allNaN.scaleW}`, '1,1,1,1');

  // real3 重复点对：(1,2,3) × 2（id 不同、分量全等 → 重复）
  const r3Dup = preprocess([
    { id: 'a', kind: POINT_KIND.REAL3, x: 1, y: 2, z: 3 },
    { id: 'b', kind: POINT_KIND.REAL3, x: 1, y: 2, z: 3 },
  ]);
  eqCheck('real3 重复点对 duplicates = [b]', '[(1,2,3,"a"),(1,2,3,"b")]', r3Dup.duplicates.join(','), 'b');
  eqCheck('real3 重复点对 n = 1', '[(1,2,3,"a"),(1,2,3,"b")]', r3Dup.n, 1);

  // complex 重复点对：z=1+1i、w=2−3i × 2
  const cDup = preprocess([
    { id: 'a', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 2, wIm: -3 },
    { id: 'b', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 2, wIm: -3 },
  ]);
  eqCheck('complex 重复点对 duplicates 长度 = 1', '[(1,1,2,-3,"a"),(1,1,2,-3,"b")]', cDup.duplicates.length, 1);
  eqCheck('complex 重复点对 n = 1', '[(1,1,2,-3,"a"),(1,1,2,-3,"b")]', cDup.n, 1);

  // complex 同 z 不同 w → 非重复（wRe/wIm 参与判定）
  const cNotDup = preprocess([
    { id: 'a', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 2, wIm: -3 },
    { id: 'b', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 2, wIm: -4 },
  ]);
  eqCheck('complex 同 z 不同 w 不判重复 n = 2', '[(1,1,2,-3,"a"),(1,1,2,-4,"b")]', cNotDup.n, 2);
  eqCheck('complex 同 z 不同 w duplicates 长度 = 0', '[(1,1,2,-3,"a"),(1,1,2,-4,"b")]', cNotDup.duplicates.length, 0);

  // real3 缺 z / complex 缺 wIm → 视为非有限分量 → 走 dropped
  const r3Missing = preprocess([{ id: 'a', kind: POINT_KIND.REAL3, x: 1, y: 2 }]);
  eqCheck('real3 缺 z → dropped 长度 = 1', '[real3(1,2) 无 z]', r3Missing.dropped.length, 1);
  eqCheck('real3 缺 z → n = 0，不抛错', '[real3(1,2) 无 z]', r3Missing.n, 0);
  const cMissing = preprocess([{ id: 'a', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 2 }]);
  eqCheck('complex 缺 wIm → dropped 长度 = 1', '[complex(1,1,2) 无 wIm]', cMissing.dropped.length, 1);
  eqCheck('complex 缺 wIm → n = 0，不抛错', '[complex(1,1,2) 无 wIm]', cMissing.n, 0);
}

// ============================================================
// 六、随机自洽（500 组随机点集，TEST.md §6 debug-fit-preprocess.ts 行）
// ============================================================
console.log('\n六、随机自洽（500 组随机点集）:');
{
  const N = 500;
  let passed = 0;
  let sampleLine = '';
  for (let i = 0; i < N; i++) {
    const kindPick = Math.floor(Math.random() * 3);
    const kind = kindPick === 0 ? POINT_KIND.REAL2 : kindPick === 1 ? POINT_KIND.REAL3 : POINT_KIND.COMPLEX;
    const count = 1 + Math.floor(Math.random() * 12); // 1..12 个点
    const rnd = (): number => (Math.random() * 2 - 1) * 1000;
    const pts: RawPoint[] = [];
    for (let j = 0; j < count; j++) {
      const id = `p${j}`;
      if (kind === POINT_KIND.REAL2) {
        pts.push({ id, kind, x: rnd(), y: rnd() });
      } else if (kind === POINT_KIND.REAL3) {
        pts.push({ id, kind, x: rnd(), y: rnd(), z: rnd() });
      } else {
        pts.push({ id, kind, x: rnd(), y: rnd(), wRe: rnd(), wIm: rnd() });
      }
      // 30% 概率注入与刚生成点完全相同的重复点（id 不同，分量全等）
      if (Math.random() < 0.3) {
        const last = pts[pts.length - 1];
        if (last !== undefined) pts.push({ ...last, id: `${id}-dup` });
      }
    }

    const p = preprocess(pts);
    let ok = p.dropped.length === 0; // 只生成有限值 → dropped 恒空
    ok = ok && p.n === p.points.length;
    ok = ok && p.points.length === pts.length - p.duplicates.length; // 去重后点数 === 原点数 − 重复数
    let prevX: number | null = null;
    let sortedOk = true;
    for (const q of p.points) {
      if (prevX !== null && q.x < prevX) sortedOk = false;
      prevX = q.x;
    }
    ok = ok && sortedOk; // 排序后 x 非降序
    let mx = 0;
    let my = 0;
    for (const q of p.points) {
      mx = Math.max(mx, Math.abs(q.x));
      my = Math.max(my, Math.abs(q.y));
    }
    ok = ok && p.scaleX === Math.max(1, mx); // scaleX === max(1, max|x|)（精确 ===）
    ok = ok && p.scaleY === Math.max(1, my); // scaleY === max(1, max|y|)（精确 ===）
    if (kind === POINT_KIND.REAL3) {
      let mz = 0;
      for (const q of p.points) {
        if (q.z !== undefined) mz = Math.max(mz, Math.abs(q.z));
      }
      ok = ok && p.scaleZ === Math.max(1, mz);
    } else {
      ok = ok && p.scaleZ === 1;
    }
    if (kind === POINT_KIND.COMPLEX) {
      let mw = 0;
      for (const q of p.points) {
        if (q.wRe !== undefined) mw = Math.max(mw, Math.abs(q.wRe));
        if (q.wIm !== undefined) mw = Math.max(mw, Math.abs(q.wIm));
      }
      ok = ok && p.scaleW === Math.max(1, mw);
    } else {
      ok = ok && p.scaleW === 1;
    }
    // sx === max|x − cx|（相对容差 1e-9，C-11）
    let sum = 0;
    for (const q of p.points) sum += q.x;
    const mean = p.points.length > 0 ? sum / p.points.length : 0;
    let mDev = 0;
    for (const q of p.points) mDev = Math.max(mDev, Math.abs(q.x - mean));
    ok = ok && Math.abs(p.sx - mDev) <= 1e-9 * Math.max(1, mDev);
    ok = ok && !('scale' in p) && !('epsilon' in p); // Preprocessed 不含 scale/epsilon 单值字段
    if (ok) passed += 1;
    if (i === 0) {
      sampleLine = `样例输入：kind=${kind}，点数=${pts.length}（含重复 ${pts.length - p.n} 个）${JSON.stringify(pts.slice(0, 2))} … → n=${p.n}，duplicates=${p.duplicates.length}，scaleX=${p.scaleX}，scaleY=${p.scaleY}，scaleZ=${p.scaleZ}，scaleW=${p.scaleW}，cx=${p.cx}，sx=${p.sx}`;
    }
  }
  report(
    '随机 500 组：去重计数 / x 非降序 / 四尺度 === / sx（相对 1e-9）/ 无 scale 单值',
    passed === N,
    `${passed}/${N} 通过`,
  );
  console.log(`  ${sampleLine}`);
}

// ============================================================
// 七、参数说明 + 末行汇总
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
