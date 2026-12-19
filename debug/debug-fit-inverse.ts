// debug/debug-fit-inverse.ts — T2.6 反函数验收脚本（TEST.md G-07 / B-11 / B-02b / B-07c + 契约 C-18 传导 + C-8）
// 无参数，用例与期望值内置；ε 写死在用例里（C-11）；无随机数、无时钟（确定性逐字节可复现）。
// ctx 由 debug 侧构造：preprocess(points) → scaleFor('inverse', p)（= scaleX，契约 C-18）→
// ctx = { scale, epsilon: EPSILON_SCALE*scale, acceptNrmse: ACCEPT_NRMSE, failNrmse: FAIL_NRMSE, redundancyMin }。
//
// 模板 g 路径用例实况（「六」节）：任务建议 x = e^y 型（y=0..4、x=e^y）。实测 exp 模板线性化初值
// 精确命中（ln x = y 线性回归 → a≈1、b≈1），LM 收敛后残差 ~1e-15 ≤ ε=5.46e-5 → confidence='exact'、
// nrmse 记 0，在 nrmse 升序挑选口径下胜出（17 模板中其余模板在该数据上均为 domain-violated /
// not-converged / nrmse>0，无并列），无需换数据。
import { FIT_THRESHOLDS, FIT_TYPE, POINT_KIND } from '../src/core/appMeta';
import { solveInverse } from '../src/core/fit/inverse';
import { preprocess, scaleFor } from '../src/core/fit/preprocess';
import type { CandidateRecord, Preprocessed, RawPoint, SolveContext } from '../src/core/fit/types';

console.log('=== debug-fit-inverse ===');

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

/** debug 侧构造 SolveContext（契约 C-18：scale = scaleFor('inverse', p) = scaleX） */
function buildCtx(p: Preprocessed, redundancyMin: number = FIT_THRESHOLDS.REDUNDANCY_MIN): SolveContext {
  const scale = scaleFor(FIT_TYPE.INVERSE, p);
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

/** 用候选 coefficients 手工求多项式 g(y) = a0 + a1·y + a2·y²（不调用 solver 内部；「一」「四」节用例 g 为二次） */
function polyG(rec: CandidateRecord, y: number): number {
  return coefValue(rec, 'a0') + coefValue(rec, 'a1') * y + coefValue(rec, 'a2') * y * y;
}

// ============================================================
// 一、G-07 主用例：x = y² + y，5 点 (0,0),(2,1),(6,2),(12,3),(20,4)
// scale = scaleFor('inverse') = scaleX = 20、ε = 2e-5（C-18 传导核心断言）
// ============================================================
console.log('\n一、G-07 主用例（x = y² + y，5 点）:');
const recG07: CandidateRecord = (() => {
  const pts: RawPoint[] = [
    real2('g1', 0, 0),
    real2('g2', 2, 1),
    real2('g3', 6, 2),
    real2('g4', 12, 3),
    real2('g5', 20, 4),
  ];
  const pG07 = preprocess(pts);
  const ctxG07 = buildCtx(pG07);
  eqCheck('G-07 scale = scaleFor(\'inverse\') = scaleX = 20（非 scaleY=4）', 'x=y²+y 5 点', ctxG07.scale, 20);
  eqCheck('G-07 epsilon = EPSILON_SCALE × 20 = 2e-5', 'x=y²+y 5 点', ctxG07.epsilon, 1e-6 * 20);
  const rec = solveInverse(ctxG07, pG07.points);
  eqCheck("G-07 type === 'inverse'", 'x=y²+y 5 点', rec.type, 'inverse');
  eqCheck("G-07 key === 'inverse'", 'x=y²+y 5 点', rec.key, 'inverse');
  eqCheck('G-07 applicable === true', 'x=y²+y 5 点', rec.applicable, true);
  eqCheck('G-07 skipReason === null', 'x=y²+y 5 点', fmtU(rec.skipReason), 'null');
  eqCheck('G-07 order === 2（二次 g 胜出）', 'x=y²+y 5 点', rec.order, 2);
  eqCheck('G-07 paramCount === 3', 'x=y²+y 5 点', rec.paramCount, 3);
  eqCheck('G-07 template === null', 'x=y²+y 5 点', fmtU(rec.template), 'null');
  eqCheck('G-07 terms === null', 'x=y²+y 5 点', fmtU(rec.terms), 'null');
  eqCheck("G-07 confidence === 'exact'", 'x=y²+y 5 点', rec.confidence, 'exact');
  eqCheck('G-07 nrmse === 0（精确通过记 0 约定）', 'x=y²+y 5 点', rec.nrmse, 0);
  eqCheck('G-07 redundant === false（n=5 ≥ 3+redundancyMin=1）', 'x=y²+y 5 点', rec.redundant, false);
  eqCheck('G-07 scale === 20（C-18 传导核心断言：内部复用 solvePolynomial 未改尺度；误取 scaleY=4 时 ε 差 5 倍必 FAIL）', 'x=y²+y 5 点', rec.scale, 20);
  eqCheck('G-07 epsilon === 2e-5（同上，C-18）', 'x=y²+y 5 点', rec.epsilon, 1e-6 * 20);
  eqCheck('G-07 coefficients 名为 a0,a1,a2（沿用多项式 g）', 'x=y²+y 5 点', rec.coefficients.map((c) => c.name).join(','), 'a0,a1,a2');
  numCheck('G-07 r2 ≈ 1', 'x=y²+y 5 点', rec.r2 ?? -1, 1, 1e-9);
  // domain：yMin/yMax = 数据 y 值域 [0,4]；xMin/xMax = g(0)/g(4) = 0/20
  numCheck('G-07 domain.yMin === 0', 'x=y²+y 5 点', rec.domain?.yMin ?? -1, 0, 2e-5);
  numCheck('G-07 domain.yMax === 4', 'x=y²+y 5 点', rec.domain?.yMax ?? -1, 4, 2e-5);
  numCheck('G-07 domain.xMin === 0（g(0)=0）', 'x=y²+y 5 点', rec.domain?.xMin ?? -1, 0, 2e-5);
  numCheck('G-07 domain.xMax === 20（g(4)=20）', 'x=y²+y 5 点', rec.domain?.xMax ?? -1, 20, 2e-5);
  // 抽样：用 coefficients 求 g（单调性检查通过由记录产出隐含证实）
  numCheck('G-07 抽样 g(0.5) = 0.75', 'coefficients', polyG(rec, 0.5), 0.75, 2e-5);
  numCheck('G-07 抽样 g(2.5) = 8.75', 'coefficients', polyG(rec, 2.5), 8.75, 2e-5);
  numCheck('G-07 抽样 g(3.5) = 15.75', 'coefficients', polyG(rec, 3.5), 15.75, 2e-5);
  // expression 为 y= 反解式（C-8），并用该式在 x=0.75 处反解验证取支正确
  const expr = rec.expression ?? '';
  report('G-07 expression 以 "y = (" 开头且含 sqrt（二次反解式）', expr.startsWith('y = (') && expr.includes('sqrt'), `实得 expression = ${expr}`);
  const a0 = coefValue(rec, 'a0');
  const a1 = coefValue(rec, 'a1');
  const a2 = coefValue(rec, 'a2');
  const d075 = a1 * a1 - 4 * a2 * (a0 - 0.75);
  const yPlus = (-a1 + Math.sqrt(d075)) / (2 * a2);
  const yMinus = (-a1 - Math.sqrt(d075)) / (2 * a2);
  numCheck('G-07 反解式 + 支在 x=0.75 处 = 0.5（±2e-5，取支正确）', 'coefficients', yPlus, 0.5, 2e-5);
  report('G-07 − 支在 x=0.75 处远离 0.5（取支唯一性）', Math.abs(yMinus - 0.5) > 1, `实得 yMinus = ${yMinus}（期望 |yMinus − 0.5| > 1）`);
  eqCheck('G-07 expression 取 + 支（含 " + sqrt"）', 'x=y²+y 5 点', expr.includes(' + sqrt'), true);
  eqCheck('G-07 notes 含「inverse: true」（DATA §8.2）', 'x=y²+y 5 点', rec.notes.includes('inverse: true'), true);
  report('G-07 返回值冻结（记录/coefficients/notes/domain）', Object.isFrozen(rec) && Object.isFrozen(rec.coefficients) && Object.isFrozen(rec.notes) && rec.domain !== null && Object.isFrozen(rec.domain), 'Object.isFrozen(record/coefficients/notes/domain)');
  return rec;
})();

// ============================================================
// 二、B-11：非单调数据 (1,−1),(0,0),(1,1)（x=y²，y 升序后 x 差分 −1/+1 变号）
// → applicable=false、skipReason='not-monotonic'、nrmse=null。
// （status='failed' / reason='lock-unsatisfiable' 属 rank 层 T2.10 的 fitPoints 主流程语义，
//   solver 层只产候选记录，本脚本不断言 status/meta。）
// ============================================================
console.log('\n二、B-11 非单调（x = y²，3 点）:');
{
  const pts: RawPoint[] = [real2('b1', 1, -1), real2('b2', 0, 0), real2('b3', 1, 1)];
  const p = preprocess(pts);
  const rec = solveInverse(buildCtx(p), p.points);
  eqCheck("B-11 applicable === false", '(1,−1),(0,0),(1,1)', rec.applicable, false);
  eqCheck("B-11 skipReason === 'not-monotonic'", '(1,−1),(0,0),(1,1)', fmtU(rec.skipReason), 'not-monotonic');
  eqCheck('B-11 nrmse === null', '(1,−1),(0,0),(1,1)', fmtU(rec.nrmse), 'null');
  eqCheck('B-11 confidence === null 且 coefficients 空', '(1,−1),(0,0),(1,1)', `${fmtU(rec.confidence)},${rec.coefficients.length}`, 'null,0');
  eqCheck("B-11 type === 'inverse' 且 expression === null 且 domain === null", '(1,−1),(0,0),(1,1)', `${rec.type},${fmtU(rec.expression)},${fmtU(rec.domain)}`, 'inverse,null,null');
}

// ============================================================
// 三、B-02b：三点 y 全相同 (1,2),(2,2),(3,2)（契约 C-3）→ 'y-range-zero'
// ============================================================
console.log('\n三、B-02b y 全同（契约 C-3）:');
{
  const pts: RawPoint[] = [real2('c1', 1, 2), real2('c2', 2, 2), real2('c3', 3, 2)];
  const p = preprocess(pts);
  const rec = solveInverse(buildCtx(p), p.points);
  eqCheck("B-02b skipReason === 'y-range-zero'", '(1,2),(2,2),(3,2)', fmtU(rec.skipReason), 'y-range-zero');
  eqCheck('B-02b applicable === false', '(1,2),(2,2),(3,2)', rec.applicable, false);
  eqCheck('B-02b 恰一条记录语义（单条 CandidateRecord 签名）且 nrmse === null', '(1,2),(2,2),(3,2)', fmtU(rec.nrmse), 'null');
}

// ============================================================
// 四、B-07c：3 点 (0,0),(2,1),(6,2)（x = y² + y），自动模式语义：
// redundancyMin=1 → redundant=true；=0 → redundant=false；
// 两种 ctx 下 coefficients/nrmse/domain 逐项 === 不变；n=paramCount=3 → notes 含插值提示。
// （不断言 status/meta 的变化——自动模式下正向 quadratic 仍会胜出，属 rank 层。）
// ============================================================
console.log('\n四、B-07c 冗余动态调整（redundancyMin 1 → 0）:');
{
  const pts: RawPoint[] = [real2('d1', 0, 0), real2('d2', 2, 1), real2('d3', 6, 2)];
  const p = preprocess(pts);
  const rec1 = solveInverse(buildCtx(p, 1), p.points);
  const rec0 = solveInverse(buildCtx(p, 0), p.points);
  eqCheck('B-07c redundancyMin=1 → redundant === true（n=3 < 3+1）', '(0,0),(2,1),(6,2)', rec1.redundant, true);
  eqCheck('B-07c redundancyMin=0 → redundant === false（n=3 ≥ 3+0）', '(0,0),(2,1),(6,2)', rec0.redundant, false);
  eqCheck('B-07c paramCount === 3 且 n === 3', '(0,0),(2,1),(6,2)', `${rec1.paramCount},${p.n}`, '3,3');
  eqCheck('B-07c 两种 ctx 下 coefficients 逐项 === 不变（求解路径不读 redundancyMin）', '(0,0),(2,1),(6,2)', JSON.stringify(rec1.coefficients) === JSON.stringify(rec0.coefficients), true);
  eqCheck('B-07c 两种 ctx 下 nrmse === 不变', '(0,0),(2,1),(6,2)', rec1.nrmse === rec0.nrmse, true);
  eqCheck('B-07c 两种 ctx 下 domain 逐项 === 不变', '(0,0),(2,1),(6,2)', JSON.stringify(rec1.domain) === JSON.stringify(rec0.domain), true);
  eqCheck('B-07c 两种 ctx 下 scale/epsilon === 不变（C-18）', '(0,0),(2,1),(6,2)', `${rec1.scale === rec0.scale},${rec1.epsilon === rec0.epsilon}`, 'true,true');
  eqCheck('B-07c notes 含「点数等于参数数，结果为插值，外推不可靠」（n=3=paramCount）', '(0,0),(2,1),(6,2)', rec1.notes.includes('点数等于参数数，结果为插值，外推不可靠'), true);
  eqCheck('B-07c notes 含「插值解，自由度为 0」（redundant=true 时）', '(0,0),(2,1),(6,2)', rec1.notes.includes('插值解，自由度为 0'), true);
  eqCheck('B-07c applicable === true 且 confidence === \'exact\'（3 点二次精确插值）', '(0,0),(2,1),(6,2)', `${rec1.applicable},${fmtU(rec1.confidence)}`, 'true,exact');
  numCheck('B-07c scale === scaleX = 6', '(0,0),(2,1),(6,2)', rec1.scale, 6, 0);
}

// ============================================================
// 五、前置分支（恰一条记录，kind 检查先于点数，B-01/B-04 同口径）
// ============================================================
console.log('\n五、前置分支（空 / n=1 / n=2 / real3 / complex）:');
{
  // 空数组
  const pEmpty = preprocess([]);
  const rEmpty = solveInverse(buildCtx(pEmpty), pEmpty.points);
  eqCheck("空数组 skipReason === 'points-insufficient'", '[]', fmtU(rEmpty.skipReason), 'points-insufficient');
  eqCheck('空数组 applicable === false 且 paramCount === 0', '[]', `${rEmpty.applicable},${rEmpty.paramCount}`, 'false,0');

  // n=1
  const p1 = preprocess([real2('q1', 3, 7)]);
  const r1 = solveInverse(buildCtx(p1), p1.points);
  eqCheck("n=1 skipReason === 'points-insufficient'（先于极差判定）", '[(3,7)]', fmtU(r1.skipReason), 'points-insufficient');
  eqCheck('n=1 applicable === false 且 nrmse === null', '[(3,7)]', `${r1.applicable},${fmtU(r1.nrmse)}`, 'false,null');

  // n=2
  const p2 = preprocess([real2('q1', 0, 0), real2('q2', 2, 1)]);
  const r2 = solveInverse(buildCtx(p2), p2.points);
  eqCheck("n=2 skipReason === 'points-insufficient'", '(0,0),(2,1)', fmtU(r2.skipReason), 'points-insufficient');
  eqCheck('n=2 expression === null 且 domain === null', '(0,0),(2,1)', `${fmtU(r2.expression)},${fmtU(r2.domain)}`, 'null,null');

  // real3（kind 检查先于点数）
  const pR3 = preprocess([
    { id: 't1', kind: POINT_KIND.REAL3, x: 0, y: 0, z: 1 },
    { id: 't2', kind: POINT_KIND.REAL3, x: 1, y: 1, z: 2 },
    { id: 't3', kind: POINT_KIND.REAL3, x: 2, y: 4, z: 3 },
    { id: 't4', kind: POINT_KIND.REAL3, x: 3, y: 9, z: 4 },
  ]);
  const rR3 = solveInverse(buildCtx(pR3), pR3.points);
  eqCheck("real3 单条记录 skipReason === 'no-third-dimension'（kind 检查先于点数）", '4 个 real3 点', fmtU(rR3.skipReason), 'no-third-dimension');
  eqCheck('real3 applicable === false 且 paramCount === 0 且 order === null', '4 个 real3 点', `${rR3.applicable},${rR3.paramCount},${fmtU(rR3.order)}`, 'false,0,null');
  eqCheck('real3 scale/epsilon 沿 ctx', '4 个 real3 点', `${rR3.scale === buildCtx(pR3).scale},${rR3.epsilon === buildCtx(pR3).epsilon}`, 'true,true');

  // complex
  const pCx = preprocess([
    { id: 'z1', kind: POINT_KIND.COMPLEX, x: 0, y: 0, wRe: 1, wIm: 0 },
    { id: 'z2', kind: POINT_KIND.COMPLEX, x: 1, y: 1, wRe: 0, wIm: 1 },
    { id: 'z3', kind: POINT_KIND.COMPLEX, x: 2, y: 2, wRe: 1, wIm: 1 },
    { id: 'z4', kind: POINT_KIND.COMPLEX, x: 3, y: 3, wRe: 0, wIm: 0 },
  ]);
  const rCx = solveInverse(buildCtx(pCx), pCx.points);
  eqCheck("complex 单条记录 skipReason === 'not-complex'", '4 个 complex 点', fmtU(rCx.skipReason), 'not-complex');
  eqCheck('complex applicable === false 且 coefficients 空', '4 个 complex 点', `${rCx.applicable},${rCx.coefficients.length}`, 'false,0');
}

// ============================================================
// 六、模板 g 路径：x = e^y（y=0..4 步长 1、x=e^y）→ exp 模板精确胜出（实况见文件头）
// ============================================================
console.log('\n六、模板 g 路径（x = e^y，5 点）:');
{
  const pts: RawPoint[] = [];
  for (let k = 0; k <= 4; k++) pts.push(real2(`e${k}`, Math.exp(k), k));
  const p = preprocess(pts);
  const ctx = buildCtx(p);
  eqCheck('模板路径 scale = scaleFor(\'inverse\') = scaleX = e^4', 'x=e^y 5 点', ctx.scale, Math.exp(4));
  const rec = solveInverse(ctx, p.points);
  eqCheck('模板路径 applicable === true', 'x=e^y 5 点', rec.applicable, true);
  eqCheck("模板路径 template === 'exp'（模板 g 胜出）", 'x=e^y 5 点', rec.template, 'exp');
  eqCheck('模板路径 order === null（模板 g 无阶数）', 'x=e^y 5 点', fmtU(rec.order), 'null');
  eqCheck('模板路径 paramCount === 2', 'x=e^y 5 点', rec.paramCount, 2);
  eqCheck("模板路径 confidence === 'exact'（线性化初值精确命中）", 'x=e^y 5 点', rec.confidence, 'exact');
  eqCheck('模板路径 skipReason === null', 'x=e^y 5 点', fmtU(rec.skipReason), 'null');
  eqCheck('模板路径 coefficients 名为 a,b（沿用模板 g）', 'x=e^y 5 点', rec.coefficients.map((c) => c.name).join(','), 'a,b');
  numCheck('模板路径 系数 a ≈ 1', 'coefficients', coefValue(rec, 'a'), 1, 1e-4);
  numCheck('模板路径 系数 b ≈ 1', 'coefficients', coefValue(rec, 'b'), 1, 1e-4);
  // expression 为 x = … 参数式（C-8：模板 g 不反解）
  const expr = rec.expression ?? '';
  report('模板路径 expression 以 "x = " 开头（参数式）且非 y= 反解式', expr.startsWith('x = ') && !expr.startsWith('y = '), `实得 expression = ${expr}`);
  eqCheck('模板路径 notes 含「参数形式：x = g(y)」（C-8 卡片注明）', 'x=e^y 5 点', rec.notes.includes('参数形式：x = g(y)'), true);
  eqCheck('模板路径 notes 含「inverse: true」', 'x=e^y 5 点', rec.notes.includes('inverse: true'), true);
  // domain：yMin/yMax = [0,4]；xMin/xMax = g(0)/g(4) = 1/e^4
  numCheck('模板路径 domain.yMin === 0', 'x=e^y 5 点', rec.domain?.yMin ?? -1, 0, 1e-4);
  numCheck('模板路径 domain.yMax === 4', 'x=e^y 5 点', rec.domain?.yMax ?? -1, 4, 1e-4);
  numCheck('模板路径 domain.xMin ≈ g(0) = 1', 'x=e^y 5 点', rec.domain?.xMin ?? -1, 1, 1e-4);
  numCheck('模板路径 domain.xMax ≈ g(4) = e^4', 'x=e^y 5 点', rec.domain?.xMax ?? -1, Math.exp(4), 1e-4);
  // 抽样：用系数 a,b 手工求 g(y) = a·e^(b·y)
  const gExp = (y: number): number => coefValue(rec, 'a') * Math.exp(coefValue(rec, 'b') * y);
  numCheck('模板路径 抽样 g(1) ≈ e', 'coefficients', gExp(1), Math.exp(1), 1e-4);
  numCheck('模板路径 抽样 g(2.5) ≈ e^2.5', 'coefficients', gExp(2.5), Math.exp(2.5), 1e-4);
  numCheck('模板路径 抽样 g(3.5) ≈ e^3.5', 'coefficients', gExp(3.5), Math.exp(3.5), 1e-4);
}

// ============================================================
// 七、确定性：G-07 输入两次求解 JSON.stringify 逐字节 ===
// ============================================================
console.log('\n七、确定性（G-07 输入两次求解）:');
{
  const pts: RawPoint[] = [
    real2('g1', 0, 0),
    real2('g2', 2, 1),
    real2('g3', 6, 2),
    real2('g4', 12, 3),
    real2('g5', 20, 4),
  ];
  const p = preprocess(pts);
  const ctx = buildCtx(p);
  const d1 = JSON.stringify(solveInverse(ctx, p.points));
  const d2 = JSON.stringify(solveInverse(ctx, p.points));
  eqCheck('G-07 两次求解 JSON.stringify 逐字节 ===', 'x=y²+y 5 点', d1 === d2, true);
  eqCheck('G-07 与「一」节记录逐字节一致（同输入同 ctx）', 'x=y²+y 5 点', d1 === JSON.stringify(recG07), true);
  const parsed = JSON.parse(d1) as CandidateRecord;
  eqCheck('G-07 JSON 解析后 coefficients 个数仍 === 3', 'x=y²+y 5 点', parsed.coefficients.length, 3);
}

// ============================================================
// 末行汇总（沿用 debug-fit-implicit 约定）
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
