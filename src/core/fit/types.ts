// src/core/fit/types.ts — 拟合模块核心类型（唯一真源：API.md §2 / §5.1，逐字段照抄，不增删字段）
// FitType 从 appMeta re-export（不重新定义字符串联合）；PointKind / ExpressionSource / FitConfidence
// 由 appMeta 同值常量推导，保证与 API.md §2 的联合类型逐字一致。
import type { FitType } from '../appMeta';
import { EXPRESSION_SOURCE, FIT_CONFIDENCE, POINT_KIND } from '../appMeta';

export type { FitType };

export type PointKind = (typeof POINT_KIND)[keyof typeof POINT_KIND]; // 'real2' | 'real3' | 'complex'
export type ExpressionSource = (typeof EXPRESSION_SOURCE)[keyof typeof EXPRESSION_SOURCE]; // 'manual' | 'fitted' | 'none'
export type FitConfidence = (typeof FIT_CONFIDENCE)[keyof typeof FIT_CONFIDENCE]; // 'exact' | 'accepted' | 'low'

export interface RawPoint {
  id: string;
  kind: PointKind;
  /** real2 / real3：数学坐标；complex：z 的实部/虚部 */
  x: number;
  y: number;
  /** 仅 real3 */
  z?: number;
  /** 仅 complex：w = wRe + i·wIm */
  wRe?: number;
  wIm?: number;
}

export interface Coefficient {
  name: string;
  value: number;
}

export interface FitMeta {
  type: FitType;
  /** 多项式阶数 / 隐函数阶数 / 多元阶数 */
  order: number | null;
  /** 傅里叶项数 K */
  terms: number | null;
  /** 初等复合模板名 */
  template: string | null;
  coefficients: readonly Coefficient[];
  r2: number;
  nrmse: number;
  maxResidual: number;
  domain: Domain;
  /** fittedExpression 的规范式 */
  expression: string;
  notes: readonly string[];
  confidence: FitConfidence;
  pointCount: number;
  /** 本次求解的 ctx.scale = scaleFor(type, p)，契约 C-18 */
  scale: number;
  /** 本次求解的 ctx.epsilon = EPSILON_SCALE × scale */
  epsilon: number;
}

export interface Domain {
  xMin: number | null;
  xMax: number | null;
  yMin: number | null;
  yMax: number | null;
}

export interface Preprocessed {
  /** 已过滤、去重、排序 */
  points: readonly RawPoint[];
  n: number;
  kind: PointKind;
  /** max(1, max|x|) */
  scaleX: number;
  /** max(1, max|y|) */
  scaleY: number;
  /** max(1, max|z|)；非 real3 时为 1 */
  scaleZ: number;
  /** max(1, max(|wRe|, |wIm|))；非 complex 时为 1 */
  scaleW: number;
  xMin: number;
  xMax: number;
  xRange: number;
  yMin: number;
  yMax: number;
  yRange: number;
  /** x 均值（多项式归一化用，与 scaleX 无关） */
  cx: number;
  /** max|x − cx|（多项式归一化用；xRange = 0 时为 0）。与 scaleX 语义不同，二者并存不冲突 */
  sx: number;
  dropped: readonly { id: string; reason: 'non-finite' }[];
  /** 被判重复而丢弃的 id */
  duplicates: readonly string[];
}

export interface CandidateRecord {
  /** 稳定唯一键，用于确定性 tie-break */
  key: string;
  type: FitType;
  order: number | null;
  terms: number | null;
  template: string | null;
  paramCount: number;
  applicable: boolean;
  skipReason: SkipReason | null;
  nrmse: number | null;
  maxResidual: number | null;
  r2: number | null;
  confidence: FitConfidence | null;
  /** 冗余自由度是否不足；常数/一次/二次/三次恒 false（契约 C-1） */
  redundant: boolean;
  coefficients: readonly Coefficient[];
  expression: string | null;
  domain: Domain | null;
  notes: readonly string[];
  /** 本候选求解所用的 ctx.scale（契约 C-18） */
  scale: number;
  /** 本候选求解所用的 ctx.epsilon */
  epsilon: number;
}

export type SkipReason =
  | 'points-insufficient'
  | 'x-range-zero'
  | 'y-range-zero'
  | 'no-third-dimension'
  | 'not-complex'
  | 'singular'
  | 'not-converged'
  | 'domain-violated'
  | 'not-monotonic'
  | 'degenerate'
  | 'residual-over-threshold';

export type FailReason = 'empty-points' | 'all-over-threshold' | 'lock-unsatisfiable';

export type FitOutcome =
  | { status: 'ok'; meta: FitMeta; candidates: readonly CandidateRecord[] }
  | { status: 'low'; meta: FitMeta; candidates: readonly CandidateRecord[] }
  | { status: 'failed'; best: CandidateRecord | null; candidates: readonly CandidateRecord[]; reason: FailReason };

export interface FitOptions {
  /** null = 自动（走优先级） */
  lockType: FitType | null;
  /** 锁定傅里叶时的 K，1..8；null = 递增搜索 */
  fourierTerms: number | null;
  /** 冗余自由度下限，缺省 = FIT_THRESHOLDS.REDUNDANCY_MIN（=1）；常数/一次/二次/三次恒豁免；见 CONTRACT C-1 */
  minRedundancy?: number;
}

export interface SolveContext {
  scale: number;
  epsilon: number;
  acceptNrmse: number;
  failNrmse: number;
  redundancyMin: number;
}
