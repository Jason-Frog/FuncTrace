// src/core/fit/metrics.ts — T2.1 指标计算（DATA.md §5）
// 残差口径写死：常规类型 r_i = ŷ(x_i) − y_i，由调用方算好传入（隐函数传几何距离 d_i、反函数传 g(y_i) − x_i）；
// yValues 传本次求解因变量的实际取值（反函数拟合时传 x_i，供 SS_tot 用）。
import { FIT_CONFIDENCE, FIT_THRESHOLDS } from '../appMeta';
import { AppError, ERROR_CODE } from '../errors';
import type { FitConfidence } from './types';

export interface MetricsResult {
  rmse: number;
  nrmse: number;
  maxResidual: number;
  r2: number;
  /**
   * 'exact' = maxResidual ≤ ε（此时 nrmse 记 0）；'accepted' = nrmse ≤ ACCEPT_NRMSE；
   * 'low' = ACCEPT_NRMSE < nrmse ≤ FAIL_NRMSE；
   * null = nrmse > FAIL_NRMSE → 淘汰（调用方置 skipReason='residual-over-threshold'，CandidateRecord.confidence 记 null）
   */
  confidence: FitConfidence | null;
}

/**
 * 纯函数指标计算。
 *
 * 口径写死：
 * - n = 0（空残差数组）→ 返回约定值 { rmse: 0, nrmse: 0, maxResidual: 0, r2: 1, confidence: 'exact' }
 *   （无残差可算，视为零残差的真空精确；调用方在 points-insufficient 分支自行处理，不依赖此口径做接受判定）。
 * - ε = FIT_THRESHOLDS.EPSILON_SCALE × scale（随因变量尺度缩放，不用绝对容差）。
 * - SS_tot = Σ(y_i − ȳ)²；SS_tot = 0 时：全部残差为 0 → R² = 1，否则 R² = 0。
 * - scale 非正有限 / 入参长度不一致 / 残差或 y 含非有限值 → AppError(COORD_INVALID)。
 */
export function computeMetrics(residuals: readonly number[], yValues: readonly number[], scale: number): MetricsResult {
  if (residuals.length !== yValues.length) {
    throw new AppError(ERROR_CODE.COORD_INVALID, '指标计算入参非法：residuals 与 yValues 长度必须一致');
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new AppError(ERROR_CODE.COORD_INVALID, '指标计算入参非法：scale 必须为正有限数');
  }
  for (const r of residuals) {
    if (!Number.isFinite(r)) {
      throw new AppError(ERROR_CODE.COORD_INVALID, '指标计算入参非法：残差必须全部有限');
    }
  }
  for (const y of yValues) {
    if (!Number.isFinite(y)) {
      throw new AppError(ERROR_CODE.COORD_INVALID, '指标计算入参非法：y 值必须全部有限');
    }
  }

  const n = residuals.length;
  // 口径写死：n = 0 无残差可算，返回约定值
  if (n === 0) {
    return { rmse: 0, nrmse: 0, maxResidual: 0, r2: 1, confidence: FIT_CONFIDENCE.EXACT };
  }

  let sumR2 = 0;
  let maxAbs = 0;
  for (const r of residuals) {
    sumR2 += r * r;
    const a = Math.abs(r);
    if (a > maxAbs) maxAbs = a;
  }
  const rmse = Math.sqrt(sumR2 / n);

  let meanY = 0;
  for (const y of yValues) meanY += y;
  meanY /= n;
  let ssTot = 0;
  for (const y of yValues) {
    const d = y - meanY;
    ssTot += d * d;
  }
  const r2 = ssTot === 0 ? (maxAbs === 0 ? 1 : 0) : 1 - sumR2 / ssTot;

  const epsilon = FIT_THRESHOLDS.EPSILON_SCALE * scale;
  if (maxAbs <= epsilon) {
    // 精确通过：confidence = 'exact' 且 nrmse 记 0（DATA.md §5）
    return { rmse, nrmse: 0, maxResidual: maxAbs, r2, confidence: FIT_CONFIDENCE.EXACT };
  }
  const nrmse = rmse / scale;
  if (nrmse <= FIT_THRESHOLDS.ACCEPT_NRMSE) {
    return { rmse, nrmse, maxResidual: maxAbs, r2, confidence: FIT_CONFIDENCE.ACCEPTED };
  }
  if (nrmse <= FIT_THRESHOLDS.FAIL_NRMSE) {
    return { rmse, nrmse, maxResidual: maxAbs, r2, confidence: FIT_CONFIDENCE.LOW };
  }
  return { rmse, nrmse, maxResidual: maxAbs, r2, confidence: null };
}
