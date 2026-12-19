// debug/debug-sampling.ts — T1.3 sampling 模块验收脚本（CONTRACT.md §6 / TEST.md §5.6 SM-01…SM-05）
// 无参数，用例与期望值内置；ε 写死在用例里；仅本脚本允许 Math.random（core 不允许）。
import { sampleCurve, type CurveSegment } from '../src/core/geometry/sampling';
import { AppError, ERROR_CODE } from '../src/core/errors';

console.log('=== debug-sampling ===');

let failCount = 0;
const failureList: string[] = [];

function report(name: string, ok: boolean, detail: string): void {
  if (!ok) {
    failCount += 1;
    failureList.push(`${name} — ${detail}`);
  }
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name} ${detail}`);
}

/** 数值断言：|实得 − 期望| ≤ ε（ε 写死在调用处） */
function numCheck(name: string, input: string, actual: number, expected: number, eps: number): void {
  const diff = Math.abs(actual - expected);
  const ok = diff <= eps;
  report(name, ok, `输入 ${input} 实得 ${actual}（期望 ${expected}，|差| = ${diff.toExponential(3)}，ε = ${eps}）`);
}

/** 离散断言：=== */
function eqCheck(name: string, input: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected;
  report(name, ok, `输入 ${input} 实得 ${String(actual)}（期望 ${String(expected)}，===）`);
}

/** 异常断言：AppError + code === RANGE_INVALID + 消息子串双校验 */
function errCheck(name: string, input: string, msgSub: string, fn: () => void): void {
  let thrown: unknown;
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    thrown = e;
  }
  if (!threw) {
    report(name, false, `输入 ${input} 未抛错（期望 AppError, code=${ERROR_CODE.RANGE_INVALID}，消息含 '${msgSub}'）`);
    return;
  }
  const appErr = thrown instanceof AppError ? thrown : null;
  const isApp = appErr !== null;
  const code = isApp ? appErr.code : '(非 AppError)';
  const msg = thrown instanceof Error ? thrown.message : String(thrown);
  const ok = isApp && code === ERROR_CODE.RANGE_INVALID && msg.includes(msgSub);
  report(
    name,
    ok,
    `输入 ${input} 实得 AppError(code=${code}, msg='${msg}')（期望 code=${ERROR_CODE.RANGE_INVALID} 且消息含 '${msgSub}'）`,
  );
}

/** 任一线段的 x 端点是否落在 [lo, hi] 内（含端点，容差 eps） */
function endpointsInRange(segs: readonly CurveSegment[], lo: number, hi: number, eps: number): boolean {
  return segs.every((s) => s.x0 >= lo - eps && s.x0 <= hi + eps && s.x1 >= lo - eps && s.x1 <= hi + eps);
}

/** 是否存在跨越 0 的线段（一端 x<0 一端 x>0） */
function crossesZero(segs: readonly CurveSegment[]): boolean {
  return segs.some((s) => (s.x0 < 0 && s.x1 > 0) || (s.x0 > 0 && s.x1 < 0));
}

const EPS = 1e-9;

// ============================================================
// 一、手工用例（SM-01…SM-05）
// ============================================================
console.log('\n一、手工用例（SM-01…SM-05，TEST.md §5.6）:');

// --- SM-01：f(x)=1/x 在 x=0 处断开，段数 ≥2，无跨越 0 的线段（maxSegments=100 → 101 点，网格恰含 x=0） ---
const invFn = (x: number): number => 1 / x;
const sm01 = sampleCurve(invFn, { xMin: -10, xMax: 10 }, { maxSegments: 100 });
report('SM-01 1/x 段数 ≥ 2', sm01.length >= 2, `输入 1/x, [-10,10], maxSegments=100 实得 ${sm01.length} 段（期望 ≥ 2）`);
report('SM-01 1/x 无跨越 0 的线段', !crossesZero(sm01), `实得跨 0 线段数 ${sm01.filter((s) => (s.x0 < 0 && s.x1 > 0) || (s.x0 > 0 && s.x1 < 0)).length}（期望 0）`);
report('SM-01 1/x 线段总数 ≤ maxSegments（SM-03）', sm01.length <= 100, `实得 ${sm01.length}（期望 ≤ 100）`);
// x=0 处 1/x = Infinity → 相邻两间隙必断：输出中不得有端点为 x=0 的线段
report(
  'SM-01 1/x 断点恰在 x=0（无线段端点为 0）',
  !sm01.some((s) => Math.abs(s.x0) < EPS || Math.abs(s.x1) < EPS),
  `实得端点 x=0 的线段数 ${sm01.filter((s) => Math.abs(s.x0) < EPS || Math.abs(s.x1) < EPS).length}（期望 0）`,
);
// 补充：奇数段数（网格不含 x=0，跨 0 间隙 |Δy| ≈ 20.2 > 4m 也必须断开）
const sm01odd = sampleCurve(invFn, { xMin: -10, xMax: 10 }, { maxSegments: 101 });
report(
  'SM-01补 奇数网格（不含 x=0）也无跨越 0 的线段',
  !crossesZero(sm01odd) && sm01odd.length >= 2,
  `输入 1/x, [-10,10], maxSegments=101 实得 ${sm01odd.length} 段，跨 0 线段 ${sm01odd.filter((s) => (s.x0 < 0 && s.x1 > 0) || (s.x0 > 0 && s.x1 < 0)).length} 条（期望 ≥2 段且 0 条）`,
);

// --- SM-02：f(x)=NaN 的区间整段不产出线段 ---
const sm02 = sampleCurve(() => Number.NaN, { xMin: -5, xMax: 5 }, { maxSegments: 50 });
eqCheck('SM-02 恒 NaN 区间线段总数 = 0', 'fn=()=>NaN, [-5,5], maxSegments=50', sm02.length, 0);

// --- SM-03（手工部分）：连续函数段数 ≤ maxSegments，光滑时恰 = maxSegments ---
const sm03 = sampleCurve((x: number) => x * x, { xMin: -10, xMax: 10 }, { maxSegments: 7 });
report('SM-03 x² 线段总数 ≤ 7', sm03.length <= 7, `输入 x², [-10,10], maxSegments=7 实得 ${sm03.length}（期望 ≤ 7）`);
eqCheck('SM-03 x² 光滑无间断恰 7 段', '输入 x², [-10,10], maxSegments=7', sm03.length, 7);

// --- SM-04（手工部分）：输出线段端点全部落在 range 内（含端点） ---
const sm04 = sampleCurve((x: number) => 3 * x - 1, { xMin: -3, xMax: 7 }, { maxSegments: 40 });
report(
  'SM-04 线段端点全部在 [-3,7] 内（含端点，ε=1e-9）',
  endpointsInRange(sm04, -3, 7, EPS),
  `输入 3x-1, [-3,7], maxSegments=40 实得 ${sm04.length} 段，端点 x 范围 [${Math.min(...sm04.map((s) => s.x0))}, ${Math.max(...sm04.map((s) => s.x1))}]（期望 ⊆ [-3,7]）`,
);

// --- SM-05①：f(x)=x 但 x=0 处返回 1000 → |Δy|=1001/999 > 4m（m=median=1）必断，两侧各成一段 ---
let sm05calls = 0;
const spikeFn = (x: number): number => {
  sm05calls += 1;
  return x === 0 ? 1000 : x;
};
const sm05a = sampleCurve(spikeFn, { xMin: -10, xMax: 10 }, { maxSegments: 20 });
// 20 个间隙中恰 2 个断开（x=-1→0 与 x=0→1），其余 18 个 Δy=1 ≤ 4m 连线
report(
  'SM-05① 尖峰两侧各成一段（18 段）',
  sm05a.length === 18,
  `输入 x 但 f(0)=1000, [-10,10], maxSegments=20 实得 ${sm05a.length} 段（期望 18 = 20 − 2 断隙，m=median|Δy|=1，|Δy|=1001/999 > 4）`,
);
report(
  'SM-05① 无线段触碰 x=0',
  !sm05a.some((s) => Math.abs(s.x0) < EPS || Math.abs(s.x1) < EPS),
  `实得端点 x=0 的线段数 ${sm05a.filter((s) => Math.abs(s.x0) < EPS || Math.abs(s.x1) < EPS).length}（期望 0）`,
);
eqCheck(
  'SM-05① 左侧末段到 x=-1',
  '输入 x 但 f(0)=1000, maxSegments=20',
  sm05a.some((s) => Math.abs(s.x1 - (-1)) < EPS && Math.abs(s.y1 - (-1)) < EPS) ? '存在' : '不存在',
  '存在',
);
eqCheck(
  'SM-05① 右侧首段从 x=1 起',
  '输入 x 但 f(0)=1000, maxSegments=20',
  sm05a.some((s) => Math.abs(s.x0 - 1) < EPS && Math.abs(s.y0 - 1) < EPS) ? '存在' : '不存在',
  '存在',
);
report('SM-05① 逐点求值次数 = maxSegments+1 = 21', sm05calls === 21, `实得 fn 调用 ${sm05calls} 次（期望 21 = 20+1）`);

// --- SM-05②：f(x)=0 全平（Δy 恒 0，m = 1e-12 兜底）→ 不产生任何断点 ---
const sm05b = sampleCurve(() => 0, { xMin: -5, xMax: 5 }, { maxSegments: 30 });
eqCheck('SM-05② 全平函数不断开（30 段）', 'fn=()=>0, [-5,5], maxSegments=30 实得', sm05b.length, 30);
report(
  'SM-05② 全部线段 y=0',
  sm05b.every((s) => s.y0 === 0 && s.y1 === 0),
  `实得 y 全为 0 的线段 ${sm05b.filter((s) => s.y0 === 0 && s.y1 === 0).length}/${sm05b.length}（期望全部）`,
);

// --- SM-05③：NaN / ±Infinity 必断，与 jumpFactor 无关（jumpFactor=1e6 仍断） ---
const nanAtZeroFn = (x: number): number => (x === 0 ? Number.NaN : x);
const infAtZeroFn = (x: number): number => (x === 0 ? Number.POSITIVE_INFINITY : x);
const ninfAtZeroFn = (x: number): number => (x === 0 ? Number.NEGATIVE_INFINITY : x);
for (const [label, f] of [['NaN', nanAtZeroFn], ['+Infinity', infAtZeroFn], ['-Infinity', ninfAtZeroFn]] as const) {
  const segs = sampleCurve(f, { xMin: -10, xMax: 10 }, { maxSegments: 20, jumpFactor: 1e6 });
  report(
    `SM-05③ f(0)=${label} 在 jumpFactor=1e6 下仍必断`,
    segs.length === 18 && !segs.some((s) => Math.abs(s.x0) < EPS || Math.abs(s.x1) < EPS),
    `输入 x 但 f(0)=${label}, jumpFactor=1e6 实得 ${segs.length} 段（期望 18 = 20 − 2 断隙，非有限点必断与 jumpFactor 无关）`,
  );
}

// ============================================================
// 二、抽样点对照（1/x 用例：maxSegments=100 → 101 点均匀网格）
// ============================================================
console.log('\n二、抽样点对照（1/x, [-10,10], maxSegments=100；网格 x_i = -10 + 20i/100）:');
for (const i of [0, 49, 50, 51, 100]) {
  const x = -10 + (20 * i) / 100;
  const y = invFn(x);
  const expected = x === 0 ? '±Infinity' : (1 / x).toFixed(4);
  const diff = x === 0 ? '非有限' : Math.abs(y - 1 / x).toExponential(2);
  console.log(`  i=${i}  x = ${x} → fn(x) = ${y}（期望 ${expected}，差值 ${diff}）`);
}
console.log('  说明：i=50 处 x=0，1/0 = +Infinity → 必断（C-23②）；其相邻两间隙（i=49→50、50→51）均无线段；');
console.log(`       实得 ${sm01.length} 段，其余近 0 间隙 |Δy| > 4m 亦按 C-23③ 断开，故断点集中在 x=0 附近。`);

// ============================================================
// 三、异常用例（AppError code=RANGE_INVALID + 消息子串双校验）
// ============================================================
console.log('\n三、异常用例（预期 AppError, code=RANGE_INVALID）:');
errCheck('xMin 非有限(NaN)', 'range={xMin:NaN,xMax:1}, maxSegments=10', 'xMin 必须为有限数值',
  () => sampleCurve((x: number) => x, { xMin: Number.NaN, xMax: 1 }, { maxSegments: 10 }));
errCheck('xMax 非有限(Infinity)', 'range={xMin:0,xMax:Infinity}, maxSegments=10', 'xMax 必须为有限数值',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: Number.POSITIVE_INFINITY }, { maxSegments: 10 }));
errCheck('xMin ≥ xMax', 'range={xMin:2,xMax:-2}, maxSegments=10', 'xMin 必须小于 xMax',
  () => sampleCurve((x: number) => x, { xMin: 2, xMax: -2 }, { maxSegments: 10 }));
errCheck('maxSegments = 0', 'maxSegments=0', 'maxSegments 必须为正整数',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: 1 }, { maxSegments: 0 }));
errCheck('maxSegments 非整数(1.5)', 'maxSegments=1.5', 'maxSegments 必须为正整数',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: 1 }, { maxSegments: 1.5 }));
errCheck('maxSegments 非有限(NaN)', 'maxSegments=NaN', 'maxSegments 必须为正整数',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: 1 }, { maxSegments: Number.NaN }));
errCheck('jumpFactor = 0', 'jumpFactor=0', 'jumpFactor 必须为正的有限数值',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: 1 }, { maxSegments: 10, jumpFactor: 0 }));
errCheck('jumpFactor 负数', 'jumpFactor=-2', 'jumpFactor 必须为正的有限数值',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: 1 }, { maxSegments: 10, jumpFactor: -2 }));
errCheck('jumpFactor 非有限(Infinity)', 'jumpFactor=Infinity', 'jumpFactor 必须为正的有限数值',
  () => sampleCurve((x: number) => x, { xMin: 0, xMax: 1 }, { maxSegments: 10, jumpFactor: Number.POSITIVE_INFINITY }));

// ============================================================
// 四、退化与边界
// ============================================================
console.log('\n四、退化与边界:');

// 单点区间不允许（防御）
errCheck('单点区间 xMin === xMax', 'range={xMin:5,xMax:5}, maxSegments=10', 'xMin 必须小于 xMax',
  () => sampleCurve((x: number) => x, { xMin: 5, xMax: 5 }, { maxSegments: 10 }));

// maxSegments=1：两点一线
const one = sampleCurve((x: number) => x, { xMin: 0, xMax: 2 }, { maxSegments: 1 });
eqCheck('maxSegments=1 线段数 = 1', '输入 x, [0,2], maxSegments=1', one.length, 1);
if (one.length === 1) {
  const seg = one[0];
  if (seg !== undefined) {
    numCheck('maxSegments=1 首端点 (x0,y0)', '同上', seg.x0, 0, EPS);
    numCheck('maxSegments=1 首端点 y0', '同上', seg.y0, 0, EPS);
    numCheck('maxSegments=1 末端点 x1', '同上', seg.x1, 2, EPS);
    numCheck('maxSegments=1 末端点 y1', '同上', seg.y1, 2, EPS);
  }
}

// fn 恒 ±Infinity → 整段不产出
const infAll = sampleCurve(() => Number.POSITIVE_INFINITY, { xMin: -1, xMax: 1 }, { maxSegments: 20 });
eqCheck('fn 恒 +Infinity 线段总数 = 0', 'fn=()=>Infinity, [-1,1], maxSegments=20', infAll.length, 0);

// fn 在首端点无效：f(x)=x 但 f(0)=NaN，[0,10]，N=20 → 间隙 0 断开，其余 19 条 Δy=0.5 ≤ 4m 全连
const headBad = sampleCurve((x: number) => (x === 0 ? Number.NaN : x), { xMin: 0, xMax: 10 }, { maxSegments: 20 });
eqCheck('首端点无效时线段数 = 19', '输入 x 但 f(0)=NaN, [0,10], maxSegments=20', headBad.length, 19);
report(
  '首端点无效时无线段从 x=0 出发',
  !headBad.some((s) => Math.abs(s.x0) < EPS),
  `实得 x0=0 的线段数 ${headBad.filter((s) => Math.abs(s.x0) < EPS).length}（期望 0）`,
);

// fn 在末端点无效：f(x)=x 但 f(10)=NaN，[0,10]，N=20 → 间隙 19 断开，其余 19 条全连
const tailBad = sampleCurve((x: number) => (x === 10 ? Number.NaN : x), { xMin: 0, xMax: 10 }, { maxSegments: 20 });
eqCheck('末端点无效时线段数 = 19', '输入 x 但 f(10)=NaN, [0,10], maxSegments=20', tailBad.length, 19);
report(
  '末端点无效时无线段抵达 x=10',
  !tailBad.some((s) => Math.abs(s.x1 - 10) < EPS),
  `实得 x1=10 的线段数 ${tailBad.filter((s) => Math.abs(s.x1 - 10) < EPS).length}（期望 0）`,
);

// ============================================================
// 五、随机自洽（SM-03/SM-04：800 次，段数 ≤ maxSegments 且端点均在 range 内含端点，ε=1e-9）
// ============================================================
console.log('\n五、随机自洽（SM-03/SM-04，800 次）:');
const ITERATIONS = 800;
const ENDPOINT_EPS = 1e-9;
let passed = 0;
let sampleLine = '';
for (let k = 0; k < ITERATIONS; k++) {
  const xMin = Math.random() * 20 - 10;
  const xMax = xMin + 1 + Math.random() * 20;
  const maxSegments = 1 + Math.floor(Math.random() * 150);
  const useJump = Math.random() < 0.5;
  const jumpFactor = 2 + Math.random() * 6;
  const kind = Math.floor(Math.random() * 6);
  const c0 = Math.random() * 10 - 5;
  const c1 = Math.random() * 6 - 3;
  const c2 = Math.random() * 2 - 1;
  const pole = xMin + Math.random() * (xMax - xMin);
  const stepT = xMin + Math.random() * (xMax - xMin);
  const bandLo = xMin + Math.random() * (xMax - xMin);
  const bandHi = Math.min(xMax, bandLo + Math.random() * (xMax - xMin));
  const freq = 1 + Math.random() * 10;
  const generators = [
    { label: `一次 ${c1.toFixed(3)}x+${c0.toFixed(3)}`, fn: (x: number): number => c1 * x + c0 },
    { label: `二次 ${c2.toFixed(3)}x²+${c1.toFixed(3)}x+${c0.toFixed(3)}`, fn: (x: number): number => c2 * x * x + c1 * x + c0 },
    { label: `极点 1/(x−${pole.toFixed(3)})`, fn: (x: number): number => 1 / (x - pole) },
    { label: `阶跃 x<${stepT.toFixed(3)} ? −5 : 5`, fn: (x: number): number => (x < stepT ? -5 : 5) },
    { label: `NaN 带 [${bandLo.toFixed(3)},${bandHi.toFixed(3)}]`, fn: (x: number): number => (x >= bandLo && x <= bandHi ? Number.NaN : x) },
    { label: `正弦 sin(${freq.toFixed(3)}x)`, fn: (x: number): number => Math.sin(freq * x) },
  ] as const;
  const gen = generators[kind];
  if (gen === undefined) {
    failCount += 1;
    failureList.push(`随机#${k} 生成器索引越界 kind=${kind}`);
    continue;
  }
  const fn = gen.fn;
  const opts = useJump ? { maxSegments, jumpFactor } : { maxSegments };
  const segs = sampleCurve(fn, { xMin, xMax }, opts);
  const countOk = segs.length <= maxSegments;
  const rangeOk = endpointsInRange(segs, xMin, xMax, ENDPOINT_EPS);
  const finiteOk = segs.every((s) => Number.isFinite(s.y0) && Number.isFinite(s.y1));
  if (countOk && rangeOk && finiteOk) {
    passed += 1;
  } else if (failureList.length < 20) {
    failureList.push(
      `随机#${k} (${gen.label}, x∈[${xMin.toFixed(4)},${xMax.toFixed(4)}], maxSegments=${maxSegments}${useJump ? `, jumpFactor=${jumpFactor.toFixed(3)}` : ''}) — 段数 ${segs.length}（≤${maxSegments}: ${countOk}），端点在界内: ${rangeOk}，端点 y 有限: ${finiteOk}`,
    );
    failCount += 1;
  }
  if (k === 0) {
    sampleLine = `${gen.label}，x∈[${xMin.toFixed(4)}, ${xMax.toFixed(4)}]，maxSegments=${maxSegments}${useJump ? `，jumpFactor=${jumpFactor.toFixed(3)}` : '（默认 4）'} → ${segs.length} 段`;
  }
}
report(`SM-03/SM-04 随机自洽 ${passed}/${ITERATIONS} 通过`, passed === ITERATIONS, `实得 ${passed}/${ITERATIONS}（期望 ${ITERATIONS}/${ITERATIONS}）；断言：段数 ≤ maxSegments、全部线段端点 x ∈ [xMin−1e-9, xMax+1e-9]、端点 y 有限\n  样例输入：${sampleLine}`);

// ============================================================
// 六、参数说明与末行汇总
// ============================================================
console.log('\n参数说明：本模块 debug 模式支持参数：无（用例内置）');
if (failCount === 0) {
  console.log('全部断言通过');
} else {
  console.log(`断言失败 ${failCount} 条:`);
  for (const line of failureList) {
    console.log(`  - ${line}`);
  }
}
