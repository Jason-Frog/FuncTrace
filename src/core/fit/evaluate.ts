// src/core/fit/evaluate.ts — T2.11 求值唯一入口（契约 C-16）
// 口径：
// - 契约 C-16：渲染（layerCurves/buildContentBoxes/黄金样例抽样对照）一律用 fitMeta.coefficients 的
//   双精度数值直接求值，禁止 parseExpression(meta.expression)（expression 是 6 位有效数字截断的展示串，
//   重解析引入误差）；本文件是唯一求值入口。
// - 全部函数不抛错、不依赖 DOM/随机数/时钟；标量入参非有限 → NaN（sampleImplicitContour → 空数组）；
//   type 不匹配 / order·terms·template 缺失 / 未知模板 / 所需系数缺失 → NaN（contour → 空数组）。
// - evaluateFit：仅 constant（c）/ linear·quadratic·cubic（Σ_{j=0..order} a_j·x^j，a0..a3）/
//   elementary（17 模板，公式与 templates.ts TEMPLATE_DEFS.model 逐字一致，参数按名 a,b,c 取值）/
//   fourier；其余 type → NaN。
// - fourier 相位口径：a = meta.domain.xMin、b = meta.domain.xMax（区间端点即相位原点，fourier.ts 同式），
//   ω = 2π/(b−a)，ŷ = a0 + Σ_{k=1..terms} [c_k·cos(k·ω·(x−a)) + s_k·sin(k·ω·(x−a))]；terms 为 null、
//   domain.xMin/xMax 为 null 或 b−a 非有限/为 0 → NaN。
// - evaluateInverseX：仅 inverse；template === null → 多项式 g(y) = Σ_{j=0..order} a_j·y^j（与
//   inverse.ts polyGValue 同式）；template 非 null → 模板 g（与 inverse.ts templateGValue 逐字一致，
//   参数按 coeffs 下标 0,1,2 → a,b,c 同名公式，自变量为 y）；其余 → NaN。
// - evaluateImplicitF：仅 implicit；F = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y²（implicit.ts 同式）。
// - sampleImplicitContour：仅 implicit；复用 implicit.ts traceImplicitContour（其内部防御非法 step/
//   范围 → 空数组、单轴格点数 ≤2048 夹取）；stepPx 缺省取 max(xMax−xMin, yMax−yMin)/256（自定缺省
//   步长口径）；输出 ImplicitContourSegment{x1,y1,x2,y2} → CurveSegment{x0:x1, y0:y1, x1:x2, y1:y2}。
// - evaluateMultivariateZ：仅 multivariate；阶 1 z = a + b·x + c·y0；阶 2 追加 d·x² + e·x·y0 + f·y0²
//   （multivariate.ts 模型）；其余阶 → NaN。
// - evaluateComplexProjection：仅 complex；约定 Im(z) = 0（投影口径，z = zRe 实数代入），w = a + b·z
//   （阶 2 追加 c·z²），与 complex.ts 复数乘法在 Im(z)=0 时退化一致：wRe = aRe + bRe·zRe + cRe·zRe²、
//   wIm = aIm + bIm·zRe + cIm·zRe²；其余阶 → { wRe: NaN, wIm: NaN }。
// - 返回的复合对象/数组 Object.freeze（CONTRACT 快照冻结口径）。
import type { CurveSegment } from '../geometry/sampling';
import type { ViewRange } from '../geometry/viewport';
import { traceImplicitContour } from './implicit';
import type { FitMeta } from './types';

const EMPTY_SEGMENTS: readonly CurveSegment[] = Object.freeze([]);
const NAN_W: { wRe: number; wIm: number } = Object.freeze({ wRe: Number.NaN, wIm: Number.NaN });

/** 按系数名取值（渲染口径：直接用双精度系数求值，DATA §11；缺系数 → NaN） */
function coef(meta: FitMeta, name: string): number {
  return meta.coefficients.find((c) => c.name === name)?.value ?? Number.NaN;
}

/** 防御：任一标量入参非有限 → true */
function anyNonFinite(...vs: readonly number[]): boolean {
  return vs.some((v) => !Number.isFinite(v));
}

/** 多项式 Σ_{j=0..order} a_j·t^j（系数按名 a0..a3；order 非法或所需系数缺失 → NaN） */
function polyValue(meta: FitMeta, order: number, t: number): number {
  if (!Number.isInteger(order) || order < 0) return Number.NaN;
  let v = 0;
  let pow = 1;
  for (let j = 0; j <= order; j++) {
    const a = coef(meta, `a${j}`);
    if (!Number.isFinite(a)) return Number.NaN;
    v += a * pow;
    pow *= t;
  }
  return v;
}

/**
 * 17 模板求值（与 templates.ts TEMPLATE_DEFS.model / inverse.ts templateGValue 逐字一致）；
 * 未知模板名 → NaN。缺系数时 NaN 经算术自然传播。
 */
function templateValue(template: string, a: number, b: number, c: number, t: number): number {
  switch (template) {
    case 'power':
      return a * Math.pow(t, b);
    case 'exp':
      return a * Math.exp(b * t);
    case 'log':
      return a * Math.log(t) + b;
    case 'recip':
      return a / t + b;
    case 'gauss':
      return a * Math.exp(-(b * t * t));
    case 'sin':
      return a * Math.sin(b * t + c);
    case 'cos':
      return a * Math.cos(b * t + c);
    case 'tan':
      return a * Math.tan(b * t + c);
    case 'asin':
      return a * Math.asin(b * t) + c;
    case 'acos':
      return a * Math.acos(b * t) + c;
    case 'atan':
      return a * Math.atan(b * t) + c;
    case 'sinh':
      return a * Math.sinh(b * t) + c;
    case 'cosh':
      return a * Math.cosh(b * t) + c;
    case 'tanh':
      return a * Math.tanh(b * t) + c;
    case 'logistic':
      return a / (1 + Math.exp(-b * t)) + c;
    case 'rational':
      return (a * t) / (b * t + c);
    case 'recipShift':
      return a / (t + b) + c;
    default:
      return Number.NaN;
  }
}

/**
 * 正向求值（C-16 唯一入口）：仅 constant/linear/quadratic/cubic/elementary/fourier；
 * 其余 type / 非法入参 → NaN。
 */
export function evaluateFit(meta: FitMeta, x: number): number {
  if (anyNonFinite(x)) return Number.NaN;
  switch (meta.type) {
    case 'constant':
      return coef(meta, 'c');
    case 'linear':
    case 'quadratic':
    case 'cubic': {
      const order = meta.order;
      if (order === null) return Number.NaN;
      return polyValue(meta, order, x);
    }
    case 'elementary': {
      if (meta.template === null) return Number.NaN;
      return templateValue(meta.template, coef(meta, 'a'), coef(meta, 'b'), coef(meta, 'c'), x);
    }
    case 'fourier': {
      const terms = meta.terms;
      const a = meta.domain?.xMin ?? null;
      const b = meta.domain?.xMax ?? null;
      if (terms === null || terms < 1 || a === null || b === null) return Number.NaN;
      const range = b - a;
      if (!Number.isFinite(range) || range === 0) return Number.NaN;
      const w = (2 * Math.PI) / range;
      let v = coef(meta, 'a0');
      for (let k = 1; k <= terms; k++) {
        const t = k * w * (x - a);
        v += coef(meta, `c${k}`) * Math.cos(t) + coef(meta, `s${k}`) * Math.sin(t);
      }
      return v;
    }
    default:
      return Number.NaN;
  }
}

/**
 * 反函数求值：仅 inverse；template === null → 多项式 g(y)；template 非 null → 模板 g(y)
 * （参数按 coeffs 下标 0,1,2 → a,b,c）；其余 → NaN。
 */
export function evaluateInverseX(meta: FitMeta, y: number): number {
  if (anyNonFinite(y)) return Number.NaN;
  if (meta.type !== 'inverse') return Number.NaN;
  if (meta.template !== null) {
    return templateValue(
      meta.template,
      meta.coefficients[0]?.value ?? Number.NaN,
      meta.coefficients[1]?.value ?? Number.NaN,
      meta.coefficients[2]?.value ?? Number.NaN,
      y,
    );
  }
  const order = meta.order;
  if (order === null) return Number.NaN;
  return polyValue(meta, order, y);
}

/** 隐函数 F(x, y) = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y²；非 implicit / 非法入参 → NaN */
export function evaluateImplicitF(meta: FitMeta, x: number, y: number): number {
  if (anyNonFinite(x, y)) return Number.NaN;
  if (meta.type !== 'implicit') return Number.NaN;
  return (
    coef(meta, 'a0') +
    coef(meta, 'a1') * x +
    coef(meta, 'a2') * y +
    coef(meta, 'a3') * x * x +
    coef(meta, 'a4') * x * y +
    coef(meta, 'a5') * y * y
  );
}

/**
 * 隐函数等值线（F = 0，marching squares）：仅 implicit，否则空数组；
 * stepPx 缺省取 max(xMax−xMin, yMax−yMin)/256；数组与线段对象均 Object.freeze。
 */
export function sampleImplicitContour(meta: FitMeta, viewRange: ViewRange, stepPx?: number): readonly CurveSegment[] {
  if (meta.type !== 'implicit') return EMPTY_SEGMENTS;
  const { xMin, xMax, yMin, yMax } = viewRange;
  if (anyNonFinite(xMin, xMax, yMin, yMax)) return EMPTY_SEGMENTS;
  const step = stepPx === undefined ? Math.max(xMax - xMin, yMax - yMin) / 256 : stepPx;
  const segs = traceImplicitContour((x, y) => evaluateImplicitF(meta, x, y), xMin, xMax, yMin, yMax, step);
  return Object.freeze(segs.map((s) => Object.freeze({ x0: s.x1, y0: s.y1, x1: s.x2, y1: s.y2 })));
}

/** 多元截面求值：仅 multivariate；阶 1 z = a + b·x + c·y0，阶 2 追加 d·x² + e·x·y0 + f·y0²；其余阶 → NaN */
export function evaluateMultivariateZ(meta: FitMeta, x: number, y0: number): number {
  if (anyNonFinite(x, y0)) return Number.NaN;
  if (meta.type !== 'multivariate') return Number.NaN;
  if (meta.order === 1) {
    return coef(meta, 'a') + coef(meta, 'b') * x + coef(meta, 'c') * y0;
  }
  if (meta.order === 2) {
    return (
      coef(meta, 'a') +
      coef(meta, 'b') * x +
      coef(meta, 'c') * y0 +
      coef(meta, 'd') * x * x +
      coef(meta, 'e') * x * y0 +
      coef(meta, 'f') * y0 * y0
    );
  }
  return Number.NaN;
}

/** 复变投影求值（Im(z) = 0 约定）：仅 complex；阶 1 w = a + b·z，阶 2 追加 c·z²；其余阶 → { NaN, NaN } */
export function evaluateComplexProjection(meta: FitMeta, zRe: number): { wRe: number; wIm: number } {
  if (anyNonFinite(zRe)) return NAN_W;
  if (meta.type !== 'complex') return NAN_W;
  const aRe = coef(meta, 'aRe');
  const aIm = coef(meta, 'aIm');
  const bRe = coef(meta, 'bRe');
  const bIm = coef(meta, 'bIm');
  const z2 = zRe * zRe;
  if (meta.order === 1) {
    return Object.freeze({ wRe: aRe + bRe * zRe, wIm: aIm + bIm * zRe });
  }
  if (meta.order === 2) {
    return Object.freeze({
      wRe: aRe + bRe * zRe + coef(meta, 'cRe') * z2,
      wIm: aIm + bIm * zRe + coef(meta, 'cIm') * z2,
    });
  }
  return NAN_W;
}
