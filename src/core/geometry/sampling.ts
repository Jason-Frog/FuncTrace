// src/core/geometry/sampling.ts — 曲线均匀采样与间断分段（API.md §3.3 / STAGES §3 / 契约 C-23）
// 纯数值内核：不依赖 DOM / Vue / 随机数 / 系统时钟；不修改入参，一律返回新对象。

import { AppError, ERROR_CODE } from '../errors';

/** 一条折线线段（API.md §3.3）。 */
export interface CurveSegment { x0: number; y0: number; x1: number; y1: number }

export interface SampleCurveOptions {
  /** 段数上限 N；采样点数 = N + 1，输出的线段总数天然 ≤ N。 */
  maxSegments: number;
  /** 间断判定阈值倍数，缺省 4（契约 C-23）。 */
  jumpFactor?: number;
}

/** 契约 C-23：阈值基数下限，m = max(median(有限 |Δy_i|), 1e-12)，防全平曲线 m=0 导致全断/除零。 */
const MEDIAN_FLOOR = 1e-12;

/** 契约 C-23：jumpFactor 缺省值。 */
const DEFAULT_JUMP_FACTOR = 4;

/** 中位数：升序排序后取中位；偶数个取中间两值平均；空数组返回 0（由调用方兜底 MEDIAN_FLOOR）。 */
function median(values: readonly number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(n / 2);
  const upper = sorted[mid];
  if (upper === undefined) return 0;
  if (n % 2 === 1) return upper;
  const lower = sorted[mid - 1];
  return lower === undefined ? upper : (lower + upper) / 2;
}

/**
 * 在 [xMin, xMax] 上均匀取 N+1 个点（N = maxSegments），逐点求值后按契约 C-23 分段：
 * ① m = max(median(有限 |Δy_i|), 1e-12)——只取有限差值的中位数，全非有限时兜底 1e-12；
 * ② 求值结果 NaN / ±Infinity 必断（与 jumpFactor 无关）；
 * ③ 相邻两点 |Δy_i| > jumpFactor × m 断开。
 * 视口外区间不产线段——采样点全部落在 [xMin, xMax] 内，输出线段端点天然不越界。
 * 防御：range 非有限 / xMin ≥ xMax、maxSegments 非正整数、jumpFactor 存在但非正有限 → AppError(RANGE_INVALID)。
 */
export function sampleCurve(
  fn: (x: number) => number,
  range: { xMin: number; xMax: number },
  opts: SampleCurveOptions,
): CurveSegment[] {
  if (typeof range.xMin !== 'number' || !Number.isFinite(range.xMin)) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, '采样范围非法：xMin 必须为有限数值', { xMin: String(range.xMin) });
  }
  if (typeof range.xMax !== 'number' || !Number.isFinite(range.xMax)) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, '采样范围非法：xMax 必须为有限数值', { xMax: String(range.xMax) });
  }
  if (range.xMin >= range.xMax) {
    throw new AppError(
      ERROR_CODE.RANGE_INVALID,
      '采样范围非法：xMin 必须小于 xMax',
      { xMin: range.xMin, xMax: range.xMax },
    );
  }
  if (typeof opts.maxSegments !== 'number' || !Number.isInteger(opts.maxSegments) || opts.maxSegments <= 0) {
    throw new AppError(
      ERROR_CODE.RANGE_INVALID,
      '采样参数非法：maxSegments 必须为正整数',
      { maxSegments: String(opts.maxSegments) },
    );
  }
  const jumpFactor = opts.jumpFactor === undefined ? DEFAULT_JUMP_FACTOR : opts.jumpFactor;
  if (typeof jumpFactor !== 'number' || !Number.isFinite(jumpFactor) || jumpFactor <= 0) {
    throw new AppError(
      ERROR_CODE.RANGE_INVALID,
      '采样参数非法：jumpFactor 必须为正的有限数值',
      { jumpFactor: String(jumpFactor) },
    );
  }

  const n = opts.maxSegments; // 段数上限；采样点数 = n + 1，线段总数 ≤ n
  const span = range.xMax - range.xMin;
  const xs: number[] = new Array<number>(n + 1);
  const ys: number[] = new Array<number>(n + 1);
  for (let i = 0; i <= n; i++) {
    const x = range.xMin + (span * i) / n;
    xs[i] = x;
    ys[i] = fn(x);
  }

  // 契约 C-23①：只取有限相邻差值的中位数（差值非有限 = 端点含 NaN/±Infinity，不参与基数）
  const finiteAbsDiffs: number[] = [];
  for (let i = 0; i < n; i++) {
    const y0 = ys[i];
    const y1 = ys[i + 1];
    if (y0 === undefined || y1 === undefined) continue; // 索引由循环界保证，防御性跳过
    const d = y1 - y0;
    if (Number.isFinite(d)) finiteAbsDiffs.push(Math.abs(d));
  }
  const thresholdBase = Math.max(median(finiteAbsDiffs), MEDIAN_FLOOR);

  // 相邻两点都有限且 |Δy| ≤ jumpFactor × m 才连线（C-23②③）
  const segments: CurveSegment[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    const y0 = ys[i];
    const y1 = ys[i + 1];
    if (x0 === undefined || x1 === undefined || y0 === undefined || y1 === undefined) continue;
    if (!Number.isFinite(y0) || !Number.isFinite(y1)) continue;
    if (Math.abs(y1 - y0) > jumpFactor * thresholdBase) continue;
    segments.push({ x0, y0, x1, y1 });
  }
  return segments;
}
