// src/core/fit/index.ts — T2.10 barrel（最小化：只导出主流程 + preprocess / scaleFor + 类型）
// H-10：scaleFor 必须来自 preprocess（不得在本文件重复定义）；FitType 只 re-export，不重新定义。
// 不 re-export 十个 solver（避免规划外增多）。
export { fitPoints, rankCandidates } from './rank';
export { preprocess, scaleFor } from './preprocess';
export type {
  FitType,
  PointKind,
  ExpressionSource,
  FitConfidence,
  RawPoint,
  Coefficient,
  FitMeta,
  Domain,
  Preprocessed,
  CandidateRecord,
  SkipReason,
  FailReason,
  FitOutcome,
  FitOptions,
  SolveContext,
} from './types';
