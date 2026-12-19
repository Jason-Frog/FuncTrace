// debug/debug-fit-templates.ts — T2.4 初等复合模板族验收脚本（TEST.md G-05 + B-01 前置分支 + H-11 淘汰口径）
// 无参数，用例与期望值内置；ε 写死在用例里；无随机数、无时钟（确定性逐字节可复现）。
// ctx 由 debug 侧构造：preprocess(points) → scaleFor('elementary', p) →
// ctx = { scale, epsilon: EPSILON_SCALE*scale, acceptNrmse: ACCEPT_NRMSE, failNrmse: FAIL_NRMSE, redundancyMin: REDUNDANCY_MIN }。
import { FIT_THRESHOLDS, FIT_TYPE, POINT_KIND } from '../src/core/appMeta';
import { preprocess, scaleFor } from '../src/core/fit/preprocess';
import { solveElementary } from '../src/core/fit/templates';
import type { CandidateRecord, Preprocessed, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-templates ===');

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

/** noUncheckedIndexedAccess 安全取元素 */
function at<T>(arr: readonly T[], i: number): T | undefined {
  return arr[i];
}

/** undefined → '(缺)'，null → 'null'（?? 会把合法的 null 误判为缺失，须显式区分） */
function fmtU(v: unknown): string {
  return v === undefined ? '(缺)' : String(v);
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

/** debug 侧构造 SolveContext（契约 C-18：scale = scaleFor('elementary', p)） */
function buildCtx(p: Preprocessed): SolveContext {
  const scale = scaleFor(FIT_TYPE.ELEMENTARY, p);
  return {
    scale,
    epsilon: FIT_THRESHOLDS.EPSILON_SCALE * scale,
    acceptNrmse: FIT_THRESHOLDS.ACCEPT_NRMSE,
    failNrmse: FIT_THRESHOLDS.FAIL_NRMSE,
    redundancyMin: FIT_THRESHOLDS.REDUNDANCY_MIN,
  };
}

/** 按模板名取记录 */
function byTemplate(cands: readonly CandidateRecord[], name: string): CandidateRecord | undefined {
  return cands.find((c) => c.template === name);
}

/** DATA §6.2 pickMin 本地实现：paramCount 升序 → nrmse 升序（null 视为 +∞）→ key 字典序 */
function pickKeyOf(c: CandidateRecord): [number, number, string] {
  return [c.paramCount, c.nrmse ?? Number.POSITIVE_INFINITY, c.key];
}
function pickLess(a: CandidateRecord, b: CandidateRecord): boolean {
  const ka = pickKeyOf(a);
  const kb = pickKeyOf(b);
  for (let i = 0; i < 3; i++) {
    const va = ka[i] ?? 0;
    const vb = kb[i] ?? 0;
    if (va !== vb) return va < vb;
  }
  return false;
}
function pickMinLocal(pool: readonly CandidateRecord[]): CandidateRecord | undefined {
  let best: CandidateRecord | undefined;
  for (const c of pool) {
    if (best === undefined || pickLess(c, best)) best = c;
  }
  return best;
}

/** 用 sin 形候选的 coefficients 逐点求值（渲染口径：直接用双精度数值求值，DATA §11） */
function evalSin(rec: CandidateRecord, x: number): number {
  const a = rec.coefficients.find((c) => c.name === 'a')?.value ?? Number.NaN;
  const b = rec.coefficients.find((c) => c.name === 'b')?.value ?? Number.NaN;
  const c = rec.coefficients.find((c) => c.name === 'c')?.value ?? Number.NaN;
  return a * Math.sin(b * x + c);
}

// ============================================================
// 一、G-05 主用例：13 点 x_k = k·π/6 (k=0..12)、y = sin(x_k)；scale=1, ε=1e-6
// ============================================================
console.log('\n一、G-05 主用例（正弦一个周期，13 点）:');
{
  const g05: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    g05.push(real2(`g${k}`, (k * Math.PI) / 6, Math.sin((k * Math.PI) / 6)));
  }
  const pG05 = preprocess(g05);
  const ctxG05 = buildCtx(pG05);
  eqCheck('G-05 scale = scaleY = 1', 'sin 一个周期 13 点', ctxG05.scale, 1);
  eqCheck('G-05 epsilon = EPSILON_SCALE × 1 = 1e-6', 'sin 一个周期 13 点', ctxG05.epsilon, 1e-6);
  const cands = solveElementary(ctxG05, pG05.points);
  eqCheck('G-05 记录条数 === 17（每模板一条）', 'sin 一个周期 13 点', cands.length, 17);

  const sinRec = byTemplate(cands, 'sin');
  const cosRec = byTemplate(cands, 'cos');
  eqCheck('G-05 sin 候选存在', 'sin 一个周期 13 点', sinRec !== undefined, true);
  eqCheck('G-05 cos 候选存在', 'sin 一个周期 13 点', cosRec !== undefined, true);
  for (const [name, rec] of [
    ['sin', sinRec],
    ['cos', cosRec],
  ] as const) {
    if (rec === undefined) continue;
    const tag = `${name} 候选`;
    eqCheck(`G-05 ${tag} applicable === true`, 'sin 一个周期 13 点', rec.applicable, true);
    eqCheck(`G-05 ${tag} confidence === 'exact'`, 'sin 一个周期 13 点', rec.confidence, 'exact');
    eqCheck(`G-05 ${tag} skipReason === null`, 'sin 一个周期 13 点', rec.skipReason, null);
    eqCheck(`G-05 ${tag} paramCount === 3`, 'sin 一个周期 13 点', rec.paramCount, 3);
    eqCheck(`G-05 ${tag} redundant === false`, 'sin 一个周期 13 点', rec.redundant, false);
    eqCheck(`G-05 ${tag} nrmse === 0（精确通过记 0 约定）`, 'sin 一个周期 13 点', rec.nrmse, 0);
    eqCheck(`G-05 ${tag} type === 'elementary'`, 'sin 一个周期 13 点', rec.type, 'elementary');
    eqCheck(`G-05 ${tag} order === null`, 'sin 一个周期 13 点', rec.order, null);
    eqCheck(`G-05 ${tag} terms === null`, 'sin 一个周期 13 点', rec.terms, null);
    eqCheck(`G-05 ${tag} scale === 1`, 'sin 一个周期 13 点', rec.scale, 1);
    eqCheck(`G-05 ${tag} epsilon === 1e-6`, 'sin 一个周期 13 点', rec.epsilon, 1e-6);
    eqCheck(`G-05 ${tag} key === 'elementary:${name}'`, 'sin 一个周期 13 点', rec.key, `elementary:${name}`);
    eqCheck(`G-05 ${tag} domain === null`, 'sin 一个周期 13 点', rec.domain, null);
    eqCheck(`G-05 ${tag} expression 以 'y = ' 起始`, 'sin 一个周期 13 点', (rec.expression ?? '').startsWith('y = '), true);
    eqCheck(`G-05 ${tag} coefficients 双精度含 a/b/c`, 'sin 一个周期 13 点', rec.coefficients.map((c) => c.name).join(','), 'a,b,c');
    report(`G-05 ${tag} 返回值双层冻结`, Object.isFrozen(rec) && Object.isFrozen(rec.coefficients) && Object.isFrozen(rec.notes), 'Object.isFrozen(record/coefficients/notes)');
  }

  // sin 候选系数逐点求值抽样（|实得 − 期望| ≤ 1e-6，ε 写死）
  if (sinRec !== undefined) {
    numCheck('G-05 sin 系数求值 x=π/2 → 1', 'sinRec.coefficients', evalSin(sinRec, Math.PI / 2), 1, 1e-6);
    numCheck('G-05 sin 系数求值 x=π → 0', 'sinRec.coefficients', evalSin(sinRec, Math.PI), 0, 1e-6);
    numCheck('G-05 sin 系数求值 x=3π/2 → −1', 'sinRec.coefficients', evalSin(sinRec, (3 * Math.PI) / 2), -1, 1e-6);
    numCheck('G-05 sin 系数求值 x=π/4 → 0.7071067811865476', 'sinRec.coefficients', evalSin(sinRec, Math.PI / 4), 0.7071067811865476, 1e-6);
  }

  // 平局裁决断言（TEST.md G-05：不得写死 'cos'）
  const exactRecs = cands.filter((c) => c.confidence === 'exact');
  eqCheck('G-05 精确通过记录恰 2 条（sin/cos 等价精确）', 'sin 一个周期 13 点', exactRecs.length, 2);
  const pool = cands.filter((c) => c.applicable);
  const winner = pickMinLocal(pool);
  const expectedWinner = pickMinLocal(exactRecs);
  eqCheck(
    'G-05 平局裁决：pickMin(applicable 池) 与本地实现一致（nrmse 并列 → key 字典序裁决，不写死模板名）',
    'sin 一个周期 13 点',
    winner?.key ?? '(空)',
    expectedWinner?.key ?? '(空)',
  );
  eqCheck('G-05 平局裁决胜者 confidence === exact 且 applicable', 'sin 一个周期 13 点', `${winner?.applicable},${winner?.confidence}`, 'true,exact');
}

// ============================================================
// 二、定义域违约（三组：x≤0 含 0 → power/log/recip；y 变号 → exp）
// ============================================================
console.log('\n二、定义域违约（违约模板 applicable=false、nrmse===null、confidence===null）:');
{
  // 组 1：含 x≤0 与 x=0 点 → power(x>0)、log(x>0)、recip(x≠0) 违约；无约束模板照常求解
  const domPts: RawPoint[] = [real2('d1', -2, 4), real2('d2', -1, 1), real2('d3', 0, 0), real2('d4', 1, 1), real2('d5', 2, 4)];
  const pDom = preprocess(domPts);
  const ctxDom = buildCtx(pDom);
  const candsDom = solveElementary(ctxDom, pDom.points);
  eqCheck('定义域违约组记录条数 === 17', '(−2,4),(−1,1),(0,0),(1,1),(2,4)', candsDom.length, 17);
  for (const t of ['power', 'log', 'recip'] as const) {
    const rec = byTemplate(candsDom, t);
    eqCheck(`定义域 ${t} skipReason === 'domain-violated'（x≤0 / x=0）`, '(−2,4),(−1,1),(0,0),(1,1),(2,4)', fmtU(rec?.skipReason), 'domain-violated');
    eqCheck(`定义域 ${t} applicable === false`, '(−2,4),(−1,1),(0,0),(1,1),(2,4)', fmtU(rec?.applicable), 'false');
    eqCheck(`定义域 ${t} nrmse === null`, '(−2,4),(−1,1),(0,0),(1,1),(2,4)', fmtU(rec?.nrmse), 'null');
    eqCheck(`定义域 ${t} confidence === null`, '(−2,4),(−1,1),(0,0),(1,1),(2,4)', fmtU(rec?.confidence), 'null');
    eqCheck(`定义域 ${t} maxResidual === null 且 r2 === null`, '(−2,4),(−1,1),(0,0),(1,1),(2,4)', `${fmtU(rec?.maxResidual)},${fmtU(rec?.r2)}`, 'null,null');
    eqCheck(`定义域 ${t} coefficients 空`, '(−2,4),(−1,1),(0,0),(1,1),(2,4)', rec?.coefficients.length ?? -1, 0);
  }
  const sinDom = byTemplate(candsDom, 'sin');
  eqCheck('定义域违约组 sin 照常 applicable === true', '(−2,4),(−1,1),(0,0),(1,1),(2,4)', fmtU(sinDom?.applicable), 'true');
  const cosDom = byTemplate(candsDom, 'cos');
  eqCheck('定义域违约组 cos 照常 applicable === true', '(−2,4),(−1,1),(0,0),(1,1),(2,4)', fmtU(cosDom?.applicable), 'true');

  // 组 2：y 变号 → exp（y 同号且非零）违约
  const signPts: RawPoint[] = [real2('s1', 1, 1), real2('s2', 2, -1), real2('s3', 3, 1), real2('s4', 4, -1)];
  const pSign = preprocess(signPts);
  const ctxSign = buildCtx(pSign);
  const candsSign = solveElementary(ctxSign, pSign.points);
  const expRec = byTemplate(candsSign, 'exp');
  eqCheck("定义域 exp skipReason === 'domain-violated'（y 变号）", '(1,1),(2,−1),(3,1),(4,−1)', fmtU(expRec?.skipReason), 'domain-violated');
  eqCheck('定义域 exp applicable === false 且 nrmse === null 且 confidence === null', '(1,1),(2,−1),(3,1),(4,−1)', `${fmtU(expRec?.applicable)},${fmtU(expRec?.nrmse)},${fmtU(expRec?.confidence)}`, 'false,null,null');
}

// ============================================================
// 三、LM 不收敛用例：x>0 但 y 变号 → power 'not-converged'
// 原理：power 初值策略为 ln y 对 ln x 线性回归，y 变号时 ln y 无定义 → 无有效初值，LM 无法启动；
// 且 a*x^b 在 x>0 上恒定符号（x^b > 0），数学上不可能拟合变号数据。构造确定性、可稳定复现。
// ============================================================
console.log('\n三、LM 不收敛用例（power 遇 y 变号）:');
{
  const signPts: RawPoint[] = [real2('s1', 1, 1), real2('s2', 2, -1), real2('s3', 3, 1), real2('s4', 4, -1)];
  const pSign = preprocess(signPts);
  const ctxSign = buildCtx(pSign);
  const cands = solveElementary(ctxSign, pSign.points);
  const powerRec = byTemplate(cands, 'power');
  eqCheck("not-converged power skipReason === 'not-converged'", '(1,1),(2,−1),(3,1),(4,−1)', fmtU(powerRec?.skipReason), 'not-converged');
  eqCheck('not-converged power applicable === false', '(1,1),(2,−1),(3,1),(4,−1)', fmtU(powerRec?.applicable), 'false');
  eqCheck('not-converged power nrmse === null', '(1,1),(2,−1),(3,1),(4,−1)', fmtU(powerRec?.nrmse), 'null');
  eqCheck('not-converged power confidence === null', '(1,1),(2,−1),(3,1),(4,−1)', fmtU(powerRec?.confidence), 'null');
  // 同一输入重复运行 3 次，结果逐字节一致（确定性）
  const j1 = JSON.stringify(solveElementary(ctxSign, pSign.points));
  const j2 = JSON.stringify(solveElementary(ctxSign, pSign.points));
  const j3 = JSON.stringify(solveElementary(ctxSign, pSign.points));
  eqCheck('not-converged 用例第 1/2 次运行 JSON 逐字节一致', '(1,1),(2,−1),(3,1),(4,−1)', j1 === j2, true);
  eqCheck('not-converged 用例第 2/3 次运行 JSON 逐字节一致', '(1,1),(2,−1),(3,1),(4,−1)', j2 === j3, true);
}

// ============================================================
// 四、H-11 淘汰口径：无模板能达 5% 的点集（不规则锯齿振荡数据）
// 原理：y 为不规则符号交替锯齿（无正弦/指数/有理等任何模板结构），
// 2 参数模板全部定义域违约（x=0、y 变号），3 参数模板（单调类/有理类/受限 asin/acos）
// 残差均远超 5%。断言最优 applicable 记录 applicable=true、nrmse>0.05、confidence=null、
// skipReason='residual-over-threshold'。
// ============================================================
console.log('\n四、H-11 淘汰口径（无模板达 5%）:');
{
  const ys = [3, -1, 2, -2, 2.5, -0.5, 1.5, -1.5, 0.5, -2.5, 1, -1];
  const h11: RawPoint[] = ys.map((y, k) => real2(`h${k}`, k, y));
  const pH11 = preprocess(h11);
  const ctxH11 = buildCtx(pH11);
  const cands = solveElementary(ctxH11, pH11.points);
  eqCheck('H-11 记录条数 === 17', '12 点锯齿', cands.length, 17);
  const applicable = cands.filter((c) => c.applicable && c.nrmse !== null);
  const best = pickMinLocal(applicable);
  report(
    'H-11 存在 applicable 且 nrmse 非空的记录',
    best !== undefined,
    best === undefined ? '无 applicable 记录' : `最优模板 ${best.template}，nrmse = ${best.nrmse}`,
  );
  if (best !== undefined) {
    report('H-11 最优记录 nrmse > 0.05（failNrmse，写死）', (best.nrmse ?? 0) > 0.05, `实得 nrmse = ${best.nrmse}（期望 > 0.05）`);
    eqCheck('H-11 最优记录 confidence === null', `模板 ${best.template}`, best.confidence, null);
    eqCheck("H-11 最优记录 skipReason === 'residual-over-threshold'", `模板 ${best.template}`, best.skipReason, 'residual-over-threshold');
    eqCheck('H-11 最优记录 applicable === true', `模板 ${best.template}`, best.applicable, true);
  }
}

// ============================================================
// 五、前置分支（B-01 / 契约 C-3 / C-15；每类恰 1 条记录）
// ============================================================
console.log('\n五、前置分支（单点 / 两点 / x 全同 / real3 / complex）:');
{
  // n = 1
  const p1 = preprocess([real2('q1', 3, 7)]);
  const c1 = solveElementary(buildCtx(p1), p1.points);
  eqCheck('B-01 n=1 记录恰 1 条', '[(3,7)]', c1.length, 1);
  const r1 = at(c1, 0);
  eqCheck("B-01 n=1 skipReason === 'points-insufficient'", '[(3,7)]', r1?.skipReason ?? '(缺)', 'points-insufficient');
  eqCheck('B-01 n=1 paramCount === 0 且 template === null', '[(3,7)]', `${r1?.paramCount},${r1?.template}`, '0,null');
  eqCheck('B-01 n=1 applicable === false 且 nrmse === null', '[(3,7)]', `${r1?.applicable},${r1?.nrmse}`, 'false,null');

  // n = 2
  const p2 = preprocess([real2('q1', 0, 1), real2('q2', 1, 2)]);
  const c2 = solveElementary(buildCtx(p2), p2.points);
  eqCheck('n=2 记录恰 1 条', '[(0,1),(1,2)]', c2.length, 1);
  const r2 = at(c2, 0);
  eqCheck("n=2 skipReason === 'points-insufficient'", '[(0,1),(1,2)]', r2?.skipReason ?? '(缺)', 'points-insufficient');
  eqCheck('n=2 paramCount === 0', '[(0,1),(1,2)]', r2?.paramCount ?? -1, 0);

  // n ≥ 3 且 x 全同
  const pFlat = preprocess([real2('f1', 5, 1), real2('f2', 5, 3), real2('f3', 5, 7)]);
  const cFlat = solveElementary(buildCtx(pFlat), pFlat.points);
  eqCheck('x 全同记录恰 1 条', '(5,1),(5,3),(5,7)', cFlat.length, 1);
  const rFlat = at(cFlat, 0);
  eqCheck("x 全同 skipReason === 'x-range-zero'（契约 C-3）", '(5,1),(5,3),(5,7)', rFlat?.skipReason ?? '(缺)', 'x-range-zero');
  eqCheck('x 全同 paramCount === 0 且 template === null', '(5,1),(5,3),(5,7)', `${rFlat?.paramCount},${rFlat?.template}`, '0,null');

  // real3 → no-third-dimension（kind 检查先于点数检查，n=3 仍只产 1 条）
  const pR3 = preprocess([
    { id: 't1', kind: POINT_KIND.REAL3, x: 0, y: 0, z: 1 },
    { id: 't2', kind: POINT_KIND.REAL3, x: 1, y: 1, z: 2 },
    { id: 't3', kind: POINT_KIND.REAL3, x: 2, y: 4, z: 3 },
  ]);
  const cR3 = solveElementary(buildCtx(pR3), pR3.points);
  eqCheck('real3 记录恰 1 条（kind 检查先于点数）', '3 个 real3 点', cR3.length, 1);
  const rR3 = at(cR3, 0);
  eqCheck("real3 skipReason === 'no-third-dimension'", '3 个 real3 点', rR3?.skipReason ?? '(缺)', 'no-third-dimension');
  eqCheck('real3 paramCount === 0', '3 个 real3 点', rR3?.paramCount ?? -1, 0);

  // complex → not-complex
  const pCx = preprocess([
    { id: 'z1', kind: POINT_KIND.COMPLEX, x: 0, y: 0, wRe: 1, wIm: 0 },
    { id: 'z2', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 0, wIm: 1 },
    { id: 'z3', kind: POINT_KIND.COMPLEX, x: 2, y: 2, wRe: 1, wIm: 1 },
  ]);
  const cCx = solveElementary(buildCtx(pCx), pCx.points);
  eqCheck('complex 记录恰 1 条', '3 个 complex 点', cCx.length, 1);
  const rCx = at(cCx, 0);
  eqCheck("complex skipReason === 'not-complex'", '3 个 complex 点', rCx?.skipReason ?? '(缺)', 'not-complex');
  eqCheck('complex paramCount === 0', '3 个 complex 点', rCx?.paramCount ?? -1, 0);
}

// ============================================================
// 六、排序断言（G-05 输出：paramCount 升序 → nrmse 升序（null 视 +∞）→ 模板名字典序）
// ============================================================
console.log('\n六、排序断言（基于 G-05 输出）:');
{
  const g05: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    g05.push(real2(`g${k}`, (k * Math.PI) / 6, Math.sin((k * Math.PI) / 6)));
  }
  const pG05 = preprocess(g05);
  const ctxG05 = buildCtx(pG05);
  const cands = solveElementary(ctxG05, pG05.points);
  let sortedOk = true;
  let prev: [number, number, string] | null = null;
  for (const c of cands) {
    const k = pickKeyOf(c);
    if (prev !== null) {
      let cmp = 0;
      for (let i = 0; i < 3; i++) {
        const va = prev[i] ?? 0;
        const vb = k[i] ?? 0;
        if (va !== vb) {
          cmp = va < vb ? -1 : 1;
          break;
        }
      }
      if (cmp > 0) sortedOk = false;
    }
    prev = k;
  }
  eqCheck('G-05 输出 (paramCount, nrmse??∞, template) 非降序', 'sin 一个周期 13 点', sortedOk, true);
  const expectedNames = [
    'power', 'exp', 'log', 'recip', 'gauss',
    'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'logistic', 'rational', 'recipShift',
  ];
  const actualNames = [...new Set(cands.map((c) => c.template ?? ''))].sort();
  eqCheck('G-05 模板名集合 === 17 个模板全集', 'sin 一个周期 13 点', actualNames.join(','), [...expectedNames].sort().join(','));
  eqCheck('G-05 模板名集合元素个数 === 17', 'sin 一个周期 13 点', actualNames.length, 17);
}

// ============================================================
// 七、确定性：同一输入两次求解 JSON 逐字节 ===
// ============================================================
console.log('\n七、确定性（G-05 输入两次求解）:');
{
  const g05: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    g05.push(real2(`g${k}`, (k * Math.PI) / 6, Math.sin((k * Math.PI) / 6)));
  }
  const pG05 = preprocess(g05);
  const ctxG05 = buildCtx(pG05);
  const d1 = JSON.stringify(solveElementary(ctxG05, pG05.points));
  const d2 = JSON.stringify(solveElementary(ctxG05, pG05.points));
  eqCheck('G-05 两次求解 JSON.stringify 逐字节 ===', 'sin 一个周期 13 点', d1 === d2, true);
  const cands = JSON.parse(d1) as CandidateRecord[];
  eqCheck('G-05 JSON 解析后记录条数仍 === 17', 'sin 一个周期 13 点', cands.length, 17);
}

// ============================================================
// 末行汇总（沿用 debug-fit-preprocess 约定）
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
