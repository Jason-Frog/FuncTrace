// src/core/geometry/viewport.ts — 世界↔屏幕双向映射（API.md §3.1 / 需求 3.5 / 契约 C-6、C-21）
// 纯数值内核：不依赖 DOM / Vue / 随机数 / 系统时钟；不修改入参，一律返回新对象。
import { RENDER } from '../appMeta';
import { AppError, ERROR_CODE } from '../errors';

export interface ViewRange { xMin: number; xMax: number; yMin: number; yMax: number }
export interface CanvasSize { width: number; height: number; dpr: number }

/** 视口：range 为实际视口范围（已等比扩展到铺满画布），scale 为每数学单位的 CSS 像素数（横纵共用）。 */
export interface Viewport {
  range: ViewRange;
  size: CanvasSize;
  scale: number;
  originX: number; // 世界 x=0 在屏幕上的 CSS 像素 x
  originY: number; // 世界 y=0 在屏幕上的 CSS 像素 y（屏幕 y 轴向下）
}

/** 契约 C-21：BoundingBox 类型定义在本文件（构造器 buildContentBoxes 落 T5.5，见 core/geometry/boxes.ts）。 */
export interface BoundingBox { xMin: number; xMax: number; yMin: number; yMax: number }

// ---------- 内部校验（先类型后内容） ----------

function assertFiniteField(kind: string, field: string, v: number): void {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, `${kind}非法：${field} 必须为有限数值`, { field, value: String(v) });
  }
}

function assertValidSize(size: CanvasSize): void {
  assertFiniteField('画布尺寸', 'size.width', size.width);
  assertFiniteField('画布尺寸', 'size.height', size.height);
  assertFiniteField('画布尺寸', 'size.dpr', size.dpr);
  if (size.width <= 0 || size.height <= 0 || size.dpr <= 0) {
    throw new AppError(
      ERROR_CODE.RANGE_INVALID,
      '画布尺寸非法：width、height、dpr 必须为正数',
      { width: size.width, height: size.height, dpr: size.dpr },
    );
  }
}

function assertValidRange(range: ViewRange): void {
  assertFiniteField('范围', 'range.xMin', range.xMin);
  assertFiniteField('范围', 'range.xMax', range.xMax);
  assertFiniteField('范围', 'range.yMin', range.yMin);
  assertFiniteField('范围', 'range.yMax', range.yMax);
  if (range.xMin >= range.xMax || range.yMin >= range.yMax) {
    throw new AppError(
      ERROR_CODE.RANGE_INVALID,
      '范围非法：最小值必须小于最大值',
      { xMin: range.xMin, xMax: range.xMax, yMin: range.yMin, yMax: range.yMax },
    );
  }
}

function assertFiniteCoords(kind: string, named: ReadonlyArray<readonly [string, number]>): void {
  for (const [name, v] of named) {
    assertFiniteField(kind, name, v);
  }
}

// ---------- 内部几何构造 ----------

/** 短边决定 scale：min(width / xSpan, height / ySpan)，横纵等值。 */
function computeScale(range: ViewRange, size: CanvasSize): number {
  return Math.min(size.width / (range.xMax - range.xMin), size.height / (range.yMax - range.yMin));
}

/** 契约 C-6：以输入矩形中心为中心，向短边方向等比扩展，使输入矩形完全可见且铺满画布。 */
function fittedRange(range: ViewRange, size: CanvasSize, scale: number): ViewRange {
  const cx = (range.xMin + range.xMax) / 2;
  const cy = (range.yMin + range.yMax) / 2;
  const halfW = size.width / (2 * scale);
  const halfH = size.height / (2 * scale);
  return { xMin: cx - halfW, xMax: cx + halfW, yMin: cy - halfH, yMax: cy + halfH };
}

/** 由 origin/scale/size 反推视口范围（range 恰好铺满画布）。 */
function viewportFromOrigin(size: CanvasSize, scale: number, originX: number, originY: number): Viewport {
  return {
    range: {
      xMin: -originX / scale,
      xMax: (size.width - originX) / scale,
      yMin: (originY - size.height) / scale,
      yMax: originY / scale,
    },
    size: { ...size },
    scale,
    originX,
    originY,
  };
}

function buildViewport(range: ViewRange, size: CanvasSize): Viewport {
  assertValidSize(size);
  assertValidRange(range);
  const scale = computeScale(range, size);
  const cx = (range.xMin + range.xMax) / 2;
  const cy = (range.yMin + range.yMax) / 2;
  return {
    range: fittedRange(range, size, scale),
    size: { ...size },
    scale,
    // 中心对齐：范围中心映射到画布中心
    originX: size.width / 2 - cx * scale,
    originY: size.height / 2 + cy * scale,
  };
}

// ---------- 对外 API ----------

export function createViewport(range: ViewRange, size: CanvasSize): Viewport {
  return buildViewport(range, size);
}

/** sx = originX + x * scale（x 向右为正）；sy = originY − y * scale（屏幕 y 轴向下）。 */
export function worldToScreen(vp: Viewport, x: number, y: number): { sx: number; sy: number } {
  assertFiniteCoords('坐标', [['x', x], ['y', y]]);
  return { sx: vp.originX + x * vp.scale, sy: vp.originY - y * vp.scale };
}

export function screenToWorld(vp: Viewport, sx: number, sy: number): { x: number; y: number } {
  assertFiniteCoords('屏幕坐标', [['sx', sx], ['sy', sy]]);
  return { x: (sx - vp.originX) / vp.scale, y: (vp.originY - sy) / vp.scale };
}

/** 需求 3.5 管线第 2 步：只允许整条走 resizeViewport。数学中心不变，scale 与 origin 按新尺寸重算，range 重新等比扩展铺满画布。 */
export function resizeViewport(vp: Viewport, size: CanvasSize): Viewport {
  return buildViewport(vp.range, size);
}

/** 锚点缩放：新 scale = scale × factor，(sx, sy) 处的数学坐标原地不动。 */
export function zoomAt(vp: Viewport, sx: number, sy: number, factor: number): Viewport {
  assertFiniteCoords('屏幕坐标', [['sx', sx], ['sy', sy]]);
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, '缩放系数非法：factor 必须为正的有限数值', { factor: String(factor) });
  }
  const wx = (sx - vp.originX) / vp.scale;
  const wy = (vp.originY - sy) / vp.scale;
  const newScale = vp.scale * factor;
  // 锚点 (sx, sy) 对应的 (wx, wy) 在新视口下仍映射到 (sx, sy)
  return viewportFromOrigin(vp.size, newScale, sx - wx * newScale, sy + wy * newScale);
}

/** 平移：dxPx 像素 = 世界坐标移动 dxPx / scale；内容随手势方向移动（拖右 → 内容右移）。 */
export function panBy(vp: Viewport, dxPx: number, dyPx: number): Viewport {
  assertFiniteCoords('平移量', [['dxPx', dxPx], ['dyPx', dyPx]]);
  return viewportFromOrigin(vp.size, vp.scale, vp.originX + dxPx, vp.originY + dyPx);
}

/** 契约 C-6：手动范围作为「至少包含该矩形」的最小视口，返回扩展后的实际范围。 */
export function fitRangeToCanvas(range: ViewRange, size: CanvasSize): ViewRange {
  assertValidSize(size);
  assertValidRange(range);
  return fittedRange(range, size, computeScale(range, size));
}

/**
 * 契约 C-21：纯函数——所有 box 取并集后各方向向外扩 AUTO_MARGIN（10%）；
 * 空数组 / 无有效 box 回落 DEFAULT_RANGE（[-10,10]²）。
 * 跳过含非有限值或 xMin > xMax / yMin > yMax 的无效 box；退化 box（零跨度，如单点）视为有效。
 */
export function computeAutoRange(boxes: readonly BoundingBox[]): ViewRange {
  let xMin = Number.POSITIVE_INFINITY;
  let xMax = Number.NEGATIVE_INFINITY;
  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    const fields: ReadonlyArray<readonly [string, number]> =
      [['xMin', b.xMin], ['xMax', b.xMax], ['yMin', b.yMin], ['yMax', b.yMax]];
    let valid = true;
    for (const [, v] of fields) {
      if (typeof v !== 'number' || !Number.isFinite(v)) { valid = false; break; }
    }
    if (!valid || b.xMin > b.xMax || b.yMin > b.yMax) continue;
    xMin = Math.min(xMin, b.xMin);
    xMax = Math.max(xMax, b.xMax);
    yMin = Math.min(yMin, b.yMin);
    yMax = Math.max(yMax, b.yMax);
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || !Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    const d = RENDER.DEFAULT_RANGE;
    return { xMin: -d, xMax: d, yMin: -d, yMax: d };
  }
  const marginX = (xMax - xMin) * RENDER.AUTO_MARGIN;
  const marginY = (yMax - yMin) * RENDER.AUTO_MARGIN;
  return { xMin: xMin - marginX, xMax: xMax + marginX, yMin: yMin - marginY, yMax: yMax + marginY };
}
