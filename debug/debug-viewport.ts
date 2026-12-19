// debug/debug-viewport.ts — T1.1 viewport 模块验收脚本（CONTRACT.md §6 / TEST.md §5.4 VP-01…VP-08）
// 无参数，用例与期望值内置；ε 写死在用例里；仅本脚本允许 Math.random（core 不允许）。
import {
  createViewport,
  worldToScreen,
  screenToWorld,
  resizeViewport,
  zoomAt,
  panBy,
  fitRangeToCanvas,
  computeAutoRange,
  type ViewRange,
  type CanvasSize,
  type Viewport,
  type BoundingBox,
} from '../src/core/geometry/viewport';
import { AppError, ERROR_CODE } from '../src/core/errors';

console.log('=== debug-viewport ===');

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

const EPS = 1e-9;

// ============================================================
// 一、手工用例（API.md §3.1 示例精确值 + VP-02…VP-08）
// ============================================================
console.log('\n一、手工用例（API.md 示例精确值 + VP-02…VP-08）:');

// --- API.md 示例：createViewport({-10,10,-10,10},{800,600,dpr:2}) → scale=30, originX=400, originY=300 ---
const vpEx = createViewport({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, { width: 800, height: 600, dpr: 2 });
numCheck('API示例 scale（短边 min(800/20,600/20)=30）', 'range[-10,10]², size 800×600×2', vpEx.scale, 30, EPS);
numCheck('API示例 originX', 'range[-10,10]², size 800×600×2', vpEx.originX, 400, EPS);
numCheck('API示例 originY', 'range[-10,10]², size 800×600×2', vpEx.originY, 300, EPS);
numCheck('API示例 range.xMin（等比扩展 −13.3333…）', '同上', vpEx.range.xMin, -40 / 3, EPS);
numCheck('API示例 range.xMax', '同上', vpEx.range.xMax, 40 / 3, EPS);
numCheck('API示例 range.yMin（长边方向不扩展）', '同上', vpEx.range.yMin, -10, EPS);
numCheck('API示例 range.yMax', '同上', vpEx.range.yMax, 10, EPS);
// API.md 抽样点：worldToScreen(vp, 3, -2) → {490, 360}
const sEx = worldToScreen(vpEx, 3, -2);
numCheck('API示例 worldToScreen(3,-2).sx', 'vpEx, (3,-2)', sEx.sx, 490, EPS);
numCheck('API示例 worldToScreen(3,-2).sy', 'vpEx, (3,-2)', sEx.sy, 360, EPS);
const wEx = screenToWorld(vpEx, 490, 360);
numCheck('API示例 screenToWorld(490,360).x', 'vpEx, (490,360)', wEx.x, 3, EPS);
numCheck('API示例 screenToWorld(490,360).y', 'vpEx, (490,360)', wEx.y, -2, EPS);

// --- VP-02：resizeViewport 后等比（横纵单位像素长度比 === 1）；scale 由短边决定 ---
const vpR = resizeViewport(vpEx, { width: 1200, height: 600, dpr: 1 });
const ratioX = 1200 / (vpR.range.xMax - vpR.range.xMin);
const ratioY = 600 / (vpR.range.yMax - vpR.range.yMin);
numCheck('VP-02 resize 后 x 方向每单位像素数', 'vpEx → size 1200×600×1', ratioX, vpR.scale, EPS);
numCheck('VP-02 resize 后 y 方向每单位像素数', 'vpEx → size 1200×600×1', ratioY, vpR.scale, EPS);
const ratio = ratioX / ratioY;
numCheck('VP-02 横纵单位像素长度比 === 1', 'vpEx → size 1200×600×1', ratio, 1, EPS);
// 短边：扩展前 range（vpEx.range 26.6667×20）的短边比 = 600/20 = 30 < 1200/26.6667 = 45
numCheck('VP-02 scale 由短边决定（= 600/20 = 30）', 'vpEx → size 1200×600×1', vpR.scale, 30, EPS);
const cxBefore = (vpEx.range.xMin + vpEx.range.xMax) / 2;
const cyBefore = (vpEx.range.yMin + vpEx.range.yMax) / 2;
const cxAfter = (vpR.range.xMin + vpR.range.xMax) / 2;
const cyAfter = (vpR.range.yMin + vpR.range.yMax) / 2;
numCheck('VP-02 resize 保持数学中心不变 x', 'vpEx → size 1200×600×1', cxAfter, cxBefore, EPS);
numCheck('VP-02 resize 保持数学中心不变 y', 'vpEx → size 1200×600×1', cyAfter, cyBefore, EPS);
// 入参不可变（CONTRACT §7）：resize 不得改动原 vp
eqCheck('VP-02 原视口未被修改（入参不可变）', 'vpEx.scale', vpEx.scale, 30);
eqCheck('VP-02 原视口 size 引用不变', 'vpEx.size.dpr', vpEx.size.dpr, 2);

// --- VP-03：zoomAt(vp, sx, sy, 2) 后 (sx,sy) 对应的数学坐标变化 ≤ 1e-9（锚点不动） ---
const anchorSx = 517;
const anchorSy = 233;
const worldBeforeZoom = screenToWorld(vpEx, anchorSx, anchorSy);
const vpZ = zoomAt(vpEx, anchorSx, anchorSy, 2);
const worldAfterZoom = screenToWorld(vpZ, anchorSx, anchorSy);
numCheck('VP-03 锚点缩放后锚点世界坐标不变 x', `vpEx, (sx=${anchorSx}, sy=${anchorSy}), factor=2`, worldAfterZoom.x, worldBeforeZoom.x, EPS);
numCheck('VP-03 锚点缩放后锚点世界坐标不变 y', `vpEx, (sx=${anchorSx}, sy=${anchorSy}), factor=2`, worldAfterZoom.y, worldBeforeZoom.y, EPS);
numCheck('VP-03 新 scale = 旧 scale × 2', `vpEx, factor=2`, vpZ.scale, vpEx.scale * 2, EPS);

// --- VP-04：computeAutoRange([box]) 结果 = 包围盒向外扩展 10% ---
const boxSingle: BoundingBox = { xMin: 0, xMax: 10, yMin: 0, yMax: 10 };
const auto1 = computeAutoRange([boxSingle]);
numCheck('VP-04 单 box 外扩 10% xMin', 'box{0,10,0,10}', auto1.xMin, -1, EPS);
numCheck('VP-04 单 box 外扩 10% xMax', 'box{0,10,0,10}', auto1.xMax, 11, EPS);
numCheck('VP-04 单 box 外扩 10% yMin', 'box{0,10,0,10}', auto1.yMin, -1, EPS);
numCheck('VP-04 单 box 外扩 10% yMax', 'box{0,10,0,10}', auto1.yMax, 11, EPS);

// --- VP-05：computeAutoRange([]) → x∈[-10,10]、y∈[-10,10] ---
const autoEmpty = computeAutoRange([]);
numCheck('VP-05 空数组回落 xMin', 'boxes=[]', autoEmpty.xMin, -10, EPS);
numCheck('VP-05 空数组回落 xMax', 'boxes=[]', autoEmpty.xMax, 10, EPS);
numCheck('VP-05 空数组回落 yMin', 'boxes=[]', autoEmpty.yMin, -10, EPS);
numCheck('VP-05 空数组回落 yMax', 'boxes=[]', autoEmpty.yMax, 10, EPS);

// --- VP-06：fitRangeToCanvas 宽高比不匹配时扩展短边方向，输入矩形完全可见（契约 C-6） ---
// 输入 10×5（宽:高=2），画布 800×600（宽:高=4/3）→ 短边是 y，scale=min(80,120)=80
const fit1 = fitRangeToCanvas({ xMin: 0, xMax: 10, yMin: 0, yMax: 5 }, { width: 800, height: 600, dpr: 1 });
numCheck('VP-06 fit 后 x 跨度不扩展（长边）', 'range{0,10,0,5}, 800×600', fit1.xMax - fit1.xMin, 10, EPS);
numCheck('VP-06 fit 后 y 跨度扩展到 600/80 = 7.5（短边）', 'range{0,10,0,5}, 800×600', fit1.yMax - fit1.yMin, 7.5, EPS);
numCheck('VP-06 fit 保持中心 x', 'range{0,10,0,5}, 800×600', (fit1.xMin + fit1.xMax) / 2, 5, EPS);
numCheck('VP-06 fit 保持中心 y', 'range{0,10,0,5}, 800×600', (fit1.yMin + fit1.yMax) / 2, 2.5, EPS);
const c6ok1 = fit1.xMin <= 0 + EPS && fit1.xMax >= 10 - EPS && fit1.yMin <= 0 + EPS && fit1.yMax >= 5 - EPS;
eqCheck('VP-06 输入矩形完全可见（C-6）', 'range{0,10,0,5}, 800×600', c6ok1, true);
// 反向：输入 5×10（宽:高=1/2），画布 800×600 → 短边是 x，scale=min(160,60)=60，x 扩展到 800/60≈13.3333
const fit2 = fitRangeToCanvas({ xMin: 0, xMax: 5, yMin: 0, yMax: 10 }, { width: 800, height: 600, dpr: 1 });
numCheck('VP-06 反向 fit x 跨度扩展到 800/60（短边）', 'range{0,5,0,10}, 800×600', fit2.xMax - fit2.xMin, 800 / 60, EPS);
numCheck('VP-06 反向 fit y 跨度不扩展（长边）', 'range{0,5,0,10}, 800×600', fit2.yMax - fit2.yMin, 10, EPS);
const c6ok2 = fit2.xMin <= 0 + EPS && fit2.xMax >= 5 - EPS && fit2.yMin <= 0 + EPS && fit2.yMax >= 10 - EPS;
eqCheck('VP-06 反向输入矩形完全可见（C-6）', 'range{0,5,0,10}, 800×600', c6ok2, true);

// --- VP-07：createViewport 传入 width=0 → 抛 AppError，code='RANGE_INVALID' ---
errCheck('VP-07 width=0 抛 RANGE_INVALID', 'size{0,600,2}', '正数', () => {
  createViewport({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, { width: 0, height: 600, dpr: 2 });
});

// --- VP-08：panBy(100, 0) 后 screenToWorld 差值 = 100 / scale ---
const vpP = createViewport({ xMin: -10, xMax: 10, yMin: -10, yMax: 10 }, { width: 800, height: 600, dpr: 2 });
const wP0 = screenToWorld(vpP, 400, 300); // (0, 0)
const vpP2 = panBy(vpP, 100, 0);
const wP1 = screenToWorld(vpP2, 400, 300); // 同一屏幕点：内容右移 100px → 世界坐标左移 100/scale
numCheck('VP-08 panBy(100,0) 同屏幕点世界坐标差值 = 100/scale', 'vpP, panBy(100,0), screen(400,300)', wP0.x - wP1.x, 100 / vpP.scale, EPS);
numCheck('VP-08 panBy(100,0) y 方向不动', 'vpP, panBy(100,0), screen(400,300)', wP1.y - wP0.y, 0, EPS);

// ============================================================
// 二、抽样点往返对照（worldToScreen → screenToWorld）
// ============================================================
console.log('\n二、抽样点往返对照（worldToScreen → screenToWorld, ε = 1e-9）:');
const sampleVps: ReadonlyArray<readonly [string, Viewport]> = [
  ['vpEx(800×600,dpr2,[-13.33,13.33]×[-10,10])', vpEx],
  ['vpZ(锚点缩放×2)', vpZ],
  ['vpR(resize 1200×600)', vpR],
  ['vpP2(panBy 100,0)', vpP2],
];
const samplePoints: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [3, -2], [-13, 7], [0.5, -0.25], [-0.001, 0.001], [123.456, -789.012],
];
for (const [vpName, svp] of sampleVps) {
  for (const [px, py] of samplePoints) {
    const sc = worldToScreen(svp, px, py);
    const back = screenToWorld(svp, sc.sx, sc.sy);
    const dx = Math.abs(back.x - px);
    const dy = Math.abs(back.y - py);
    const ok = dx <= EPS && dy <= EPS;
    report(
      `往返 ${vpName}`,
      ok,
      `输入 (${px}, ${py}) → screen(${sc.sx.toFixed(4)}, ${sc.sy.toFixed(4)}) → world(${back.x}, ${back.y})（期望 (${px}, ${py})，差 dx=${dx.toExponential(2)}, dy=${dy.toExponential(2)}）`,
    );
  }
}

// ============================================================
// 三、异常用例（AppError + code === RANGE_INVALID + 消息子串）
// ============================================================
console.log('\n三、异常用例（预期错误类型 AppError, code=RANGE_INVALID）:');
const goodRange: ViewRange = { xMin: -10, xMax: 10, yMin: -10, yMax: 10 };
const goodSize: CanvasSize = { width: 800, height: 600, dpr: 2 };
const badTypeSize = { width: '800', height: 600, dpr: 2 } as unknown as CanvasSize;
const badTypeRange = { xMin: 'a', xMax: 10, yMin: -10, yMax: 10 } as unknown as ViewRange;

errCheck('尺寸 height=0', 'size{800,0,2}', '正数', () => createViewport(goodRange, { width: 800, height: 0, dpr: 2 }));
errCheck('尺寸 dpr=0', 'size{800,600,0}', '正数', () => createViewport(goodRange, { width: 800, height: 600, dpr: 0 }));
errCheck('尺寸 dpr=-1', 'size{800,600,-1}', '正数', () => createViewport(goodRange, { width: 800, height: 600, dpr: -1 }));
errCheck('尺寸 dpr=NaN', 'size{800,600,NaN}', '有限数值', () => createViewport(goodRange, { width: 800, height: 600, dpr: Number.NaN }));
errCheck('尺寸 width 类型错误', "size{'800',600,2}", '有限数值', () => createViewport(goodRange, badTypeSize));
errCheck('范围 xMin===xMax', 'range{10,10,-10,10}', '必须小于最大值', () => createViewport({ xMin: 10, xMax: 10, yMin: -10, yMax: 10 }, goodSize));
errCheck('范围 xMin>xMax', 'range{11,10,-10,10}', '必须小于最大值', () => createViewport({ xMin: 11, xMax: 10, yMin: -10, yMax: 10 }, goodSize));
errCheck('范围 yMin>yMax', 'range{-10,10,5,-5}', '必须小于最大值', () => createViewport({ xMin: -10, xMax: 10, yMin: 5, yMax: -5 }, goodSize));
errCheck('范围 yMax=Infinity', 'range{-10,10,-10,∞}', '有限数值', () => createViewport({ xMin: -10, xMax: 10, yMin: -10, yMax: Number.POSITIVE_INFINITY }, goodSize));
errCheck('范围字段类型错误', "range{'a',10,…}", '有限数值', () => createViewport(badTypeRange, goodSize));
errCheck('resizeViewport 尺寸非法', 'vpEx, size{0,600,2}', '正数', () => resizeViewport(vpEx, { width: 0, height: 600, dpr: 2 }));
errCheck('fitRangeToCanvas 范围非法', 'range{1,0,0,1}, 800×600', '必须小于最大值', () => fitRangeToCanvas({ xMin: 1, xMax: 0, yMin: 0, yMax: 1 }, goodSize));
errCheck('zoomAt factor=0', 'vpEx, factor=0', '正的有限数值', () => zoomAt(vpEx, 400, 300, 0));
errCheck('zoomAt factor=-2', 'vpEx, factor=-2', '正的有限数值', () => zoomAt(vpEx, 400, 300, -2));
errCheck('zoomAt factor=Infinity', 'vpEx, factor=∞', '正的有限数值', () => zoomAt(vpEx, 400, 300, Number.POSITIVE_INFINITY));
errCheck('panBy dxPx=NaN', 'vpEx, panBy(NaN,0)', '有限数值', () => panBy(vpEx, Number.NaN, 0));
errCheck('worldToScreen 坐标 NaN', 'vpEx, (NaN,0)', '有限数值', () => worldToScreen(vpEx, Number.NaN, 0));

// ============================================================
// 四、退化与边界
// ============================================================
console.log('\n四、退化与边界:');

// 退化 box（零跨度 = 单点）：并集为点，10% × 0 跨度 = 0 边距，结果保持退化区间
const pointBox: BoundingBox = { xMin: 1, xMax: 1, yMin: 2, yMax: 2 };
const autoPoint = computeAutoRange([pointBox]);
numCheck('退化 box（单点）xMin', 'box{1,1,2,2}', autoPoint.xMin, 1, EPS);
numCheck('退化 box（单点）xMax', 'box{1,1,2,2}', autoPoint.xMax, 1, EPS);
numCheck('退化 box（单点）yMin', 'box{1,1,2,2}', autoPoint.yMin, 2, EPS);
numCheck('退化 box（单点）yMax', 'box{1,1,2,2}', autoPoint.yMax, 2, EPS);

// 退化 box 与正常 box 混合：并集取正常部分再扩 10%
const autoMix = computeAutoRange([pointBox, { xMin: 0, xMax: 4, yMin: 0, yMax: 2 }]);
numCheck('退化+正常 box 并集 xMin', '[{1,1,2,2},{0,4,0,2}]', autoMix.xMin, -0.4, EPS);
numCheck('退化+正常 box 并集 xMax', '[{1,1,2,2},{0,4,0,2}]', autoMix.xMax, 4.4, EPS);
numCheck('退化+正常 box 并集 yMin', '[{1,1,2,2},{0,4,0,2}]', autoMix.yMin, -0.2, EPS);
numCheck('退化+正常 box 并集 yMax', '[{1,1,2,2},{0,4,0,2}]', autoMix.yMax, 2.2, EPS);

// 无效 box（xMin>xMax / 非有限值）被跳过；全部无效 → 回落 [-10,10]²
const autoSkip = computeAutoRange([{ xMin: 5, xMax: 1, yMin: 0, yMax: 2 }, { xMin: 0, xMax: 4, yMin: 0, yMax: 2 }]);
numCheck('无效 box 被跳过 xMin', '[{5,1,0,2},{0,4,0,2}]', autoSkip.xMin, -0.4, EPS);
numCheck('无效 box 被跳过 xMax', '[{5,1,0,2},{0,4,0,2}]', autoSkip.xMax, 4.4, EPS);
const autoAllInvalid = computeAutoRange([
  { xMin: 5, xMax: 1, yMin: 0, yMax: 2 },
  { xMin: Number.NaN, xMax: 3, yMin: 0, yMax: 2 },
]);
numCheck('全部无效 box 回落 xMin', '[{5,1,…},{NaN,3,…}]', autoAllInvalid.xMin, -10, EPS);
numCheck('全部无效 box 回落 yMax', '[{5,1,…},{NaN,3,…}]', autoAllInvalid.yMax, 10, EPS);

// 极小范围 + 极大 dpr 的边界视口仍满足往返
const vpTiny = createViewport({ xMin: 1e-9, xMax: 2e-9, yMin: -1e-9, yMax: 1e-9 }, { width: 320, height: 240, dpr: 3 });
const tinyBack = screenToWorld(vpTiny, worldToScreen(vpTiny, 1.5e-9, 0.5e-9).sx, worldToScreen(vpTiny, 1.5e-9, 0.5e-9).sy);
numCheck('极小范围往返 x', 'range[1e-9,2e-9]×[-1e-9,1e-9], 320×240×3, 点(1.5e-9,0.5e-9)', tinyBack.x, 1.5e-9, 1e-15);
numCheck('极小范围往返 y', 'range[1e-9,2e-9]×[-1e-9,1e-9], 320×240×3, 点(1.5e-9,0.5e-9)', tinyBack.y, 0.5e-9, 1e-15);

// zoomAt 与 panBy 链式操作后 range 仍精确铺满画布
const vpChain = panBy(zoomAt(vpEx, 200, 150, 0.5), -37, 81);
numCheck('链式操作后 range 铺满画布（x 跨度 = width/scale）', 'zoom(0.5)→pan(-37,81)', vpChain.range.xMax - vpChain.range.xMin, 800 / vpChain.scale, EPS);
numCheck('链式操作后 range 铺满画布（y 跨度 = height/scale）', 'zoom(0.5)→pan(-37,81)', vpChain.range.yMax - vpChain.range.yMin, 600 / vpChain.scale, EPS);

// ============================================================
// 五、随机自洽（VP-01：500 组随机点往返差 ≤ 1e-9）
// ============================================================
console.log('\n五、随机自洽（VP-01）:');
{
  const N = 500;
  let passed = 0;
  let sampleLine = '';
  for (let i = 0; i < N; i++) {
    // 随机视口：跨度 0.01–1000，中心 ±1000；画布 200–1600 × 150–1200，dpr 1–3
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
    // 视口内随机点（屏幕坐标随机 → 世界坐标）
    const sx = Math.random() * size.width;
    const sy = Math.random() * size.height;
    const w = screenToWorld(vp, sx, sy);
    const s = worldToScreen(vp, w.x, w.y);
    const dx = Math.abs(s.sx - sx);
    const dy = Math.abs(s.sy - sy);
    if (dx <= EPS && dy <= EPS) {
      passed += 1;
    } else if (sampleLine === '') {
      sampleLine = `首例失败：range=${JSON.stringify(range)} size=${JSON.stringify(size)} screen(${sx},${sy}) → world(${w.x},${w.y}) → screen(${s.sx},${s.sy}) 差 dx=${dx}, dy=${dy}`;
    }
    if (i === 0) {
      sampleLine = `样例输入：range=${JSON.stringify(range)} size=${JSON.stringify(size)} screen(${sx.toFixed(4)},${sy.toFixed(4)}) → world(${w.x.toPrecision(12)},${w.y.toPrecision(12)}) → screen(${s.sx.toFixed(4)},${s.sy.toFixed(4)}) 差 dx=${dx.toExponential(3)}, dy=${dy.toExponential(3)}`;
    }
  }
  const ok = passed === N;
  report(`VP-01 随机往返自洽（screenToWorld∘worldToScreen 差 ≤ 1e-9）`, ok, `${passed}/${N} 通过`);
  console.log(`  ${sampleLine}`);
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
