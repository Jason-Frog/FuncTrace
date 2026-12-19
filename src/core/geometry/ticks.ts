// src/core/geometry/ticks.ts — 坐标轴刻度生成（API.md §3.2 / STAGES §3 第 2 条 / TEST.md TK-01…TK-03）
// 纯数值内核：不依赖 DOM / Vue / 随机数 / 系统时钟；不修改入参，一律返回新对象。
import { AppError, ERROR_CODE } from '../errors';
import type { Viewport } from './viewport';

/** 单个刻度：value 为数学坐标值（x 轴或 y 轴共用一个数组，靠 major 区分主次）。 */
export interface Tick { value: number; label: string; major: boolean }

export interface TickOptions {
  majorTarget: number;   // 每轴主刻度目标数（niceStep 的 targetCount）
  minorPerMajor: number; // 每个主刻度派生的次刻度数（次刻度总数 = 主刻度总数 × minorPerMajor）
  labelDigits: number;   // 标签小数位数（非负整数）
}

export interface TickResult { major: Tick[]; minor: Tick[] }

// ---------- 参数防御 ----------

function assertFiniteSpan(span: number): void {
  if (!Number.isFinite(span)) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, '刻度步长非法：span 必须为有限数值', { span: String(span) });
  }
  if (span <= 0) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, '刻度步长非法：span 必须为正数', { span });
  }
}

function assertPositiveInt(field: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, `刻度参数非法：${field} 必须为正整数`, { field, value: String(value) });
  }
}

function assertNonNegativeInt(field: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError(ERROR_CODE.RANGE_INVALID, `刻度参数非法：${field} 必须为非负整数`, { field, value: String(value) });
  }
}

// ---------- niceStep ----------

/**
 * 在 {1,2,5} × 10^k 中选取最接近 span/targetCount 的步长。
 * raw = span / targetCount；量级 mag = 10^floor(log10(raw))，r = raw / mag ∈ [1,10)，
 * 就近吸附到 {1,2,5,10}（吸附到 10 即进位到下一量级，结果仍属 {1,2,5} × 10^k）。
 * 距离相等时取较小候选（确定性）。
 */
export function niceStep(span: number, targetCount: number): number {
  assertFiniteSpan(span);
  assertPositiveInt('targetCount', targetCount);
  const raw = span / targetCount;
  const exponent = Math.floor(Math.log10(raw));
  let magnitude = Math.pow(10, exponent);
  let r = raw / magnitude;
  // 修正 log10/pow 的浮点误差，保证 r ∈ [1, 10)
  if (r < 1) { magnitude /= 10; r *= 10; } else if (r >= 10) { magnitude *= 10; r /= 10; }
  const candidates: readonly number[] = [1, 2, 5, 10];
  let best = 1;
  let bestDist = Math.abs(r - 1);
  for (const c of candidates) {
    const d = Math.abs(r - c);
    if (d < bestDist) { best = c; bestDist = d; }
  }
  return best * magnitude;
}

// ---------- label 格式化 ----------

/**
 * 标签规则：value.toFixed(labelDigits) 后去掉小数部分的多余尾零与孤立小数点，
 * "-0" 归一为 "0"。例：digits=1 时 2 → "2"、2.5 → "2.5"、0 → "0"、-0.6 → "-0.6"。
 */
function formatLabel(value: number, digits: number): string {
  let s = value.toFixed(digits);
  if (s.includes('.')) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  if (s === '-0') {
    s = '0';
  }
  return s;
}

// ---------- 单轴刻度 ----------

interface AxisTicks { major: Tick[]; minor: Tick[] }

/**
 * 单轴主刻度：取 i ∈ [ceil(min/step), floor(max/step)]，value = i × step（乘法而非累加，避免误差累积），
 * 边界用相对容差 tol = step × 1e-9 判定落入视口（浮点商取整的 ±1ulp 误差），故主刻度全部落在视口范围内（含端点）。
 * 次刻度：对每个主刻度 value 衍生 j = 1..minorPerMajor 的 value + j × (step / minorPerMajor)，
 * 保证次刻度数 = 主刻度数 × minorPerMajor（TEST.md TK-03 的精确计数判据；不按视口裁剪次刻度）。
 */
function ticksForAxis(min: number, max: number, step: number, opts: TickOptions): AxisTicks {
  const major: Tick[] = [];
  const minor: Tick[] = [];
  const tol = step * 1e-9;
  const i0 = Math.ceil(min / step - 1e-9);
  const i1 = Math.floor(max / step + 1e-9);
  const minorStep = step / opts.minorPerMajor;
  for (let i = i0; i <= i1; i++) {
    const value = i * step;
    if (value < min - tol || value > max + tol) continue;
    major.push({ value, label: formatLabel(value, opts.labelDigits), major: true });
    for (let j = 1; j <= opts.minorPerMajor; j++) {
      const mv = value + j * minorStep;
      minor.push({ value: mv, label: formatLabel(mv, opts.labelDigits), major: false });
    }
  }
  return { major, minor };
}

// ---------- 对外 API ----------

/** 对 x、y 两轴各算一次 niceStep 并生成主/次刻度；两轴刻度合并进同一 major/minor 数组。 */
export function generateTicks(vp: Viewport, opts: TickOptions): TickResult {
  assertPositiveInt('majorTarget', opts.majorTarget);
  assertPositiveInt('minorPerMajor', opts.minorPerMajor);
  assertNonNegativeInt('labelDigits', opts.labelDigits);
  const { xMin, xMax, yMin, yMax } = vp.range;
  const fields: ReadonlyArray<readonly [string, number]> =
    [['xMin', xMin], ['xMax', xMax], ['yMin', yMin], ['yMax', yMax]];
  for (const [name, v] of fields) {
    if (!Number.isFinite(v)) {
      throw new AppError(ERROR_CODE.RANGE_INVALID, '刻度生成非法：viewport.range 必须为有限数值', { field: name, value: String(v) });
    }
  }
  const xStep = niceStep(xMax - xMin, opts.majorTarget);
  const yStep = niceStep(yMax - yMin, opts.majorTarget);
  const x = ticksForAxis(xMin, xMax, xStep, opts);
  const y = ticksForAxis(yMin, yMax, yStep, opts);
  return { major: [...x.major, ...y.major], minor: [...x.minor, ...y.minor] };
}
