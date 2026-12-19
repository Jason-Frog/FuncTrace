// debug/debug-ticks.ts — T1.2 ticks 模块验收脚本（CONTRACT.md §6 / TEST.md §5.5 TK-01…TK-03）
// 无参数，用例与期望值内置；ε 写死在用例里；仅本脚本允许 Math.random（core 不允许）。
// Viewport 一律经 createViewport 构造，不手写假对象。
import { createViewport, type Viewport, type ViewRange, type CanvasSize } from '../src/core/geometry/viewport';
import { generateTicks, niceStep, type Tick, type TickOptions } from '../src/core/geometry/ticks';
import { AppError, ERROR_CODE } from '../src/core/errors';

console.log('=== debug-ticks ===');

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

/** 异常断言：AppError + code === RANGE_INVALID + 消息子串 */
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

/** noUncheckedIndexedAccess 安全取数组元素 */
function tickAt(arr: readonly Tick[], i: number): Tick | undefined {
  return arr[i];
}

/** 通用 generateTicks 断言：主刻度全部落在视口范围内（含端点，容差 = 各轴 step × 1e-9）+ 次刻度计数精确成立 */
function checkViewportTicks(name: string, vp: Viewport, opts: TickOptions): { majorCount: number; minorCount: number } {
  const res = generateTicks(vp, opts);
  const xStep = niceStep(vp.range.xMax - vp.range.xMin, opts.majorTarget);
  const yStep = niceStep(vp.range.yMax - vp.range.yMin, opts.majorTarget);
  const tolX = xStep * 1e-9;
  const tolY = yStep * 1e-9;
  let allInRange = true;
  let allFinite = true;
  let firstBad = '';
  for (const t of res.major) {
    if (!Number.isFinite(t.value)) {
      allFinite = false;
      if (firstBad === '') firstBad = `value=${t.value}`;
      continue;
    }
    const inX = t.value >= vp.range.xMin - tolX && t.value <= vp.range.xMax + tolX;
    const inY = t.value >= vp.range.yMin - tolY && t.value <= vp.range.yMax + tolY;
    if (!inX && !inY) {
      allInRange = false;
      if (firstBad === '') firstBad = `value=${t.value} 不在 x[${vp.range.xMin},${vp.range.xMax}] 也不在 y[${vp.range.yMin},${vp.range.yMax}]`;
    }
  }
  const expectedMinor = res.major.length * opts.minorPerMajor;
  const countOk = res.minor.length === expectedMinor;
  const labelsOk = res.major.every((t) => typeof t.label === 'string' && t.label.length > 0);
  const ok = allInRange && allFinite && countOk && labelsOk;
  report(
    name,
    ok,
    `majorTarget=${opts.majorTarget} minorPerMajor=${opts.minorPerMajor} labelDigits=${opts.labelDigits} → 主刻度 ${res.major.length} 个（全在视口内: ${allInRange && allFinite}）次刻度 ${res.minor.length} 个（期望 ${expectedMinor} = 主刻度数 × minorPerMajor）标签非空: ${labelsOk}${firstBad === '' ? '' : ` 首个违例: ${firstBad}`}`,
  );
  return { majorCount: res.major.length, minorCount: res.minor.length };
}

// ============================================================
// 一、手工用例（TK-01 精确值 + generateTicks 手工核对）
// ============================================================
console.log('\n一、手工用例（TK-01 精确值 === + generateTicks 手工核对）:');

// --- TK-01：API.md §3.2 三条示例，离散字段一律 === ---
eqCheck('TK-01 niceStep(20, 10)', 'span=20, targetCount=10', niceStep(20, 10), 2);
eqCheck('TK-01 niceStep(0.037, 5)', 'span=0.037, targetCount=5', niceStep(0.037, 5), 0.005);
eqCheck('TK-01 niceStep(4800, 8)', 'span=4800, targetCount=8', niceStep(4800, 8), 500);

// --- generateTicks 手工核对 1：API.md §3.1 示例视口 ---
// createViewport([-10,10]², 800×600×2) → 实际 range x[-13.3333…,13.3333…] y[-10,10]
// x 跨度 80/3 ≈ 26.6667，targetCount=10 → raw=2.6667 → 就近吸附 → step=2；x 主刻度 -12..12 共 13 个
// y 跨度 20 → step=2；y 主刻度 -10..10 共 11 个 → 主刻度合计 24；minorPerMajor=4 → 次刻度 96
const vpEx = createViewport({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, { width: 800, height: 600, dpr: 2 });
const g1 = generateTicks(vpEx, { majorTarget: 10, minorPerMajor: 4, labelDigits: 1 });
const g1First = tickAt(g1.major, 0);
const g1Last = tickAt(g1.major, g1.major.length - 1);
const g1Two = g1.major.find((t) => t.value === 2);
const g1Zero = g1.major.find((t) => t.value === 0);
eqCheck('手工1 主刻度总数（x 13 + y 11）', 'vpEx, target=10/per=4/digits=1', g1.major.length, 24);
eqCheck('手工1 次刻度总数 = 24 × 4', 'vpEx, target=10/per=4/digits=1', g1.minor.length, 96);
numCheck('手工1 首个主刻度值（x 轴 -12）', 'vpEx, target=10/per=4/digits=1', g1First === undefined ? Number.NaN : g1First.value, -12, 1e-9);
numCheck('手工1 末个主刻度值（y 轴 10）', 'vpEx, target=10/per=4/digits=1', g1Last === undefined ? Number.NaN : g1Last.value, 10, 1e-9);
eqCheck('手工1 value=2 的标签（digits=1 去尾零 "2.0"→"2"）', 'vpEx, labelDigits=1', g1Two === undefined ? '(缺失)' : g1Two.label, '2');
eqCheck('手工1 value=0 的标签', 'vpEx, labelDigits=1', g1Zero === undefined ? '(缺失)' : g1Zero.label, '0');
eqCheck('手工1 主刻度 major 标记为 true', 'vpEx', g1Two === undefined ? '(缺失)' : g1Two.major, true);
const g1MinorAllFalse = g1.minor.every((t) => t.major === false);
eqCheck('手工1 次刻度 major 标记全为 false', 'vpEx', g1MinorAllFalse, true);

// --- generateTicks 手工核对 2：小数刻度 + 标签尾零剥离 ---
// createViewport([-1,1]×[-0.5,0.5], 800×600×1) → scale=min(400,600)=400 → 实际 range x[-1,1] y[-0.75,0.75]
// x 跨度 2，target=5 → raw=0.4 → step=0.5；x 主刻度 -1..1 共 5 个
// y 跨度 1.5 → raw=0.3 → step=0.2；y 主刻度 -0.6..0.6 共 7 个 → 主刻度合计 12；minorPerMajor=5 → 次刻度 60
const vpFrac = createViewport({ xMin: -1, xMax: 1, yMin: -0.5, yMax: 0.5 }, { width: 800, height: 600, dpr: 1 });
const g2 = generateTicks(vpFrac, { majorTarget: 5, minorPerMajor: 5, labelDigits: 2 });
const g2First = tickAt(g2.major, 0);
const g2Y0 = tickAt(g2.major, 5);
eqCheck('手工2 x 轴 step（niceStep(2,5)）', 'span=2, target=5', niceStep(2, 5), 0.5);
eqCheck('手工2 y 轴 step（niceStep(1.5,5)）', 'span=1.5, target=5', niceStep(1.5, 5), 0.2);
eqCheck('手工2 主刻度总数（x 5 + y 7）', 'vpFrac, target=5/per=5/digits=2', g2.major.length, 12);
eqCheck('手工2 次刻度总数 = 12 × 5', 'vpFrac, target=5/per=5/digits=2', g2.minor.length, 60);
numCheck('手工2 首个主刻度值（x 轴 -1）', 'vpFrac', g2First === undefined ? Number.NaN : g2First.value, -1, 1e-9);
numCheck('手工2 首个 y 主刻度值（-0.6）', 'vpFrac', g2Y0 === undefined ? Number.NaN : g2Y0.value, -0.6, 1e-9);
eqCheck('手工2 -0.6 标签（digits=2 "−0.60"→"-0.6"）', 'vpFrac, labelDigits=2', g2Y0 === undefined ? '(缺失)' : g2Y0.label, '-0.6');
const g2Half = g2.major.find((t) => t.value === 0.5);
eqCheck('手工2 0.5 标签（"0.50"→"0.5"）', 'vpFrac, labelDigits=2', g2Half === undefined ? '(缺失)' : g2Half.label, '0.5');

// ============================================================
// 二、异常用例（预期错误类型 AppError, code=RANGE_INVALID）
// ============================================================
console.log('\n二、异常用例（预期错误类型 AppError, code=RANGE_INVALID）:');
errCheck('niceStep span=NaN', 'span=NaN, target=10', '有限数值', () => niceStep(Number.NaN, 10));
errCheck('niceStep span=Infinity', 'span=∞, target=10', '有限数值', () => niceStep(Number.POSITIVE_INFINITY, 10));
errCheck('niceStep span=0', 'span=0, target=10', '正数', () => niceStep(0, 10));
errCheck('niceStep span=-5', 'span=-5, target=10', '正数', () => niceStep(-5, 10));
errCheck('niceStep targetCount=0', 'span=20, target=0', '正整数', () => niceStep(20, 0));
errCheck('niceStep targetCount=-1', 'span=20, target=-1', '正整数', () => niceStep(20, -1));
errCheck('niceStep targetCount=2.5', 'span=20, target=2.5', '正整数', () => niceStep(20, 2.5));
errCheck('niceStep targetCount=NaN', 'span=20, target=NaN', '正整数', () => niceStep(20, Number.NaN));
errCheck('generateTicks majorTarget=0', 'vpEx, target=0', '正整数', () => generateTicks(vpEx, { majorTarget: 0, minorPerMajor: 4, labelDigits: 1 }));
errCheck('generateTicks minorPerMajor=0', 'vpEx, per=0', '正整数', () => generateTicks(vpEx, { majorTarget: 10, minorPerMajor: 0, labelDigits: 1 }));
errCheck('generateTicks minorPerMajor=2.5', 'vpEx, per=2.5', '正整数', () => generateTicks(vpEx, { majorTarget: 10, minorPerMajor: 2.5, labelDigits: 1 }));
errCheck('generateTicks labelDigits=-1', 'vpEx, digits=-1', '非负整数', () => generateTicks(vpEx, { majorTarget: 10, minorPerMajor: 4, labelDigits: -1 }));
errCheck('generateTicks labelDigits=1.5', 'vpEx, digits=1.5', '非负整数', () => generateTicks(vpEx, { majorTarget: 10, minorPerMajor: 4, labelDigits: 1.5 }));
errCheck('generateTicks labelDigits=NaN', 'vpEx, digits=NaN', '非负整数', () => generateTicks(vpEx, { majorTarget: 10, minorPerMajor: 4, labelDigits: Number.NaN }));
// createViewport 不接受非法 range（会先抛），故构造带 Infinity range 的 Viewport 仅用于防御分支验证：
{
  const vpBad: Viewport = { ...vpEx, range: { xMin: vpEx.range.xMin, xMax: vpEx.range.xMax, yMin: vpEx.range.yMin, yMax: Number.POSITIVE_INFINITY } };
  errCheck('generateTicks range 含 Infinity', 'range yMax=∞', '有限数值', () =>
    generateTicks(vpBad, { majorTarget: 10, minorPerMajor: 4, labelDigits: 1 }),
  );
}

// ============================================================
// 三、退化与边界
// ============================================================
console.log('\n三、退化与边界:');

// span 极小 / 极大
numCheck('span 极小 niceStep(1e-9, 5)', 'span=1e-9, target=5', niceStep(1e-9, 5), 2e-10, 1e-26);
numCheck('span 极大 niceStep(1e12, 4)', 'span=1e12, target=4', niceStep(1e12, 4), 2e11, 1e5);
numCheck('量级边界 niceStep(10, 10)（raw=1 → 吸附 1）', 'span=10, target=10', niceStep(10, 10), 1, 1e-12);
numCheck('量级边界 niceStep(9.99, 10)（raw=0.999 → 吸附 1）', 'span=9.99, target=10', niceStep(9.99, 10), 1, 1e-12);
numCheck('量级边界 niceStep(10.01, 10)（raw=1.001 → 吸附 1）', 'span=10.01, target=10', niceStep(10.01, 10), 1, 1e-12);
numCheck('吸附进位 niceStep(9.9, 2)（raw=4.95 → 吸附 5）', 'span=9.9, target=2', niceStep(9.9, 2), 5, 1e-12);
numCheck('targetCount=1 niceStep(20, 1)', 'span=20, target=1', niceStep(20, 1), 20, 1e-12);

// minorPerMajor=1：次刻度数 = 主刻度数（次刻度落在相邻主刻度网格点上）
checkViewportTicks('minorPerMajor=1 计数与视口内性', vpEx, { majorTarget: 10, minorPerMajor: 1, labelDigits: 0 });

// 极小视口：range [1e-9,2e-9]×[-1e-9,1e-9]，320×240×3 → scale=1.2e11
// → 实际 range x[1.6667e-10, 2.8333e-9]（跨 2.6667e-9，居中扩展）、y[-1e-9,1e-9]（跨 2e-9）
const vpTiny = createViewport({ xMin: 1e-9, xMax: 2e-9, yMin: -1e-9, yMax: 1e-9 }, { width: 320, height: 240, dpr: 3 });
const rTiny = checkViewportTicks('极小视口（1e-9 量级）', vpTiny, { majorTarget: 5, minorPerMajor: 4, labelDigits: 12 });
eqCheck('极小视口主刻度数（x 5 + y 5 = 10）', 'vpTiny, target=5', rTiny.majorCount, 10);
const tinyStep = niceStep(vpTiny.range.xMax - vpTiny.range.xMin, 5);
numCheck('极小视口 x step = 5e-10', 'xSpan≈2.6667e-9, target=5', tinyStep, 5e-10, 1e-25);

// 极大视口：输入 range [-1e9,1e9]²，600×800×1 → scale=min(600/2e9,800/2e9)=3e-7
// → 实际 range x[-1e9,1e9]（跨 2e9，短边方向不扩展）、y[-1.3333e9,1.3333e9]（跨 2.6667e9，居中扩展）
// 两轴 step：niceStep(2e9,10)=2e8；x 主刻度 -1e9..1e9 共 11 个（端点恰在边界）；y 主刻度 -1.2e9..1.2e9 共 13 个
const vpHuge = createViewport({ xMin: -1e9, xMax: 1e9, yMin: -1e9, yMax: 1e9 }, { width: 600, height: 800, dpr: 1 });
const rHuge = checkViewportTicks('极大视口（1e9 量级）', vpHuge, { majorTarget: 10, minorPerMajor: 2, labelDigits: 0 });
eqCheck('极大视口主刻度数（x 11 + y 13 = 24）', 'vpHuge, target=10', rHuge.majorCount, 24);
eqCheck('极大视口 x 轴 step = 2e8', 'xSpan=2e9, target=10', niceStep(vpHuge.range.xMax - vpHuge.range.xMin, 10), 2e8);
const hugeFirst = tickAt(generateTicks(vpHuge, { majorTarget: 10, minorPerMajor: 2, labelDigits: 0 }).major, 0);
eqCheck('极大视口端点主刻度 -1e9 恰在视口边界', 'vpHuge', hugeFirst === undefined ? Number.NaN : hugeFirst.value, -1e9);

// labelDigits=0 与大 digits
const g0 = generateTicks(vpFrac, { majorTarget: 5, minorPerMajor: 2, labelDigits: 0 });
const g0Half = g0.major.find((t) => t.value === 0.5);
eqCheck('labelDigits=0 时 0.5 标签四舍五入为 "1"？→ 实际 "1"（toFixed(0)）', 'vpFrac, digits=0', g0Half === undefined ? '(缺失)' : g0Half.label, Math.round(0.5) === 1 ? '1' : '0');
const g6 = generateTicks(vpFrac, { majorTarget: 5, minorPerMajor: 2, labelDigits: 6 });
const g6Half = g6.major.find((t) => t.value === 0.5);
eqCheck('labelDigits=6 时 0.5 标签 "0.500000"→去尾零 "0.5"', 'vpFrac, digits=6', g6Half === undefined ? '(缺失)' : g6Half.label, '0.5');

// ============================================================
// 四、随机自洽（TK-02：结果 ∈ {1,2,5}×10^k 精确判定；TK-03：视口内性 + 次刻度计数）
// ============================================================
console.log('\n四、随机自洽（TK-02 / TK-03）:');

// --- TK-02：niceStep 结果 ∈ {1,2,5} × 10^k（判定法：s / 10^floor(log10(s)) 相对意义下 ∈ {1,2,5,10}） ---
{
  const N = 800;
  let passed = 0;
  let sampleLine = '';
  for (let i = 0; i < N; i++) {
    const exp = Math.floor(Math.random() * 22) - 9;      // 10^-9 … 10^12
    const mant = 1 + Math.random() * 9;                   // [1,10) 尾数
    const span = mant * Math.pow(10, exp);
    const targetCount = 1 + Math.floor(Math.random() * 20); // 1…20
    const s = niceStep(span, targetCount);
    const mag = Math.pow(10, Math.floor(Math.log10(s)));
    const m = s / mag;                                    // 期望相对意义下 ∈ {1,2,5,10}
    const epsRel = 1e-9;
    const ok = [1, 2, 5, 10].some((c) => Math.abs(m - c) <= epsRel * c);
    if (ok) passed += 1;
    if (i === 0) {
      sampleLine = `样例输入：span=${span.toPrecision(12)}, targetCount=${targetCount} → niceStep=${s}，尾数 s/10^floor(log10(s)) = ${m.toPrecision(12)}`;
    }
  }
  report('TK-02 随机 niceStep ∈ {1,2,5}×10^k（相对容差 1e-9）', passed === N, `${passed}/${N} 通过`);
  console.log(`  ${sampleLine}`);
}

// --- TK-03：generateTicks 主刻度全在视口内 + 次刻度数 = 主刻度数 × minorPerMajor（随机多组） ---
{
  const N = 500;
  let passed = 0;
  let sampleLine = '';
  for (let i = 0; i < N; i++) {
    const xSpan = 0.01 + Math.random() * 1000;
    const ySpan = 0.01 + Math.random() * 1000;
    const cx = (Math.random() * 2 - 1) * 1000;
    const cy = (Math.random() * 2 - 1) * 1000;
    const range: ViewRange = {
      xMin: cx - xSpan / 2, xMax: cx + xSpan / 2,
      yMin: cy - ySpan / 2, yMax: cy + ySpan / 2,
    };
    const size: CanvasSize = {
      width: 200 + Math.random() * 1400,
      height: 150 + Math.random() * 1050,
      dpr: 1 + Math.random() * 2,
    };
    const vp = createViewport(range, size);
    const opts: TickOptions = {
      majorTarget: 2 + Math.floor(Math.random() * 14),   // 2…15
      minorPerMajor: 1 + Math.floor(Math.random() * 6),  // 1…6
      labelDigits: Math.floor(Math.random() * 7),        // 0…6
    };
    const res = generateTicks(vp, opts);
    const xStep = niceStep(vp.range.xMax - vp.range.xMin, opts.majorTarget);
    const yStep = niceStep(vp.range.yMax - vp.range.yMin, opts.majorTarget);
    const tolX = xStep * 1e-9;
    const tolY = yStep * 1e-9;
    let ok = res.minor.length === res.major.length * opts.minorPerMajor;
    if (ok) {
      for (const t of res.major) {
        const inX = t.value >= vp.range.xMin - tolX && t.value <= vp.range.xMax + tolX;
        const inY = t.value >= vp.range.yMin - tolY && t.value <= vp.range.yMax + tolY;
        if (!inX && !inY) { ok = false; break; }
      }
    }
    if (ok) passed += 1;
    if (i === 0) {
      sampleLine = `样例输入：range=[${vp.range.xMin.toPrecision(10)},${vp.range.xMax.toPrecision(10)}]×[${vp.range.yMin.toPrecision(10)},${vp.range.yMax.toPrecision(10)}]，opts=${JSON.stringify(opts)} → 主刻度 ${res.major.length} 个 / 次刻度 ${res.minor.length} 个（期望 ${res.major.length * opts.minorPerMajor}）`;
    }
  }
  report('TK-03 随机主刻度视口内 + 次刻度计数精确', passed === N, `${passed}/${N} 通过`);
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
