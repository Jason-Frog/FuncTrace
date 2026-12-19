// src/core/appMeta.ts — 跨模块冻结常量唯一真源，值逐字取自 API.md §1.2
export const APP_VERSION = '1.0.0';
export const SCHEMA_VERSION = 1;

export const LIMITS = Object.freeze({
  MAX_FUNCTIONS: 200,
  HISTORY_DEPTH: 100,
  PALETTE_SIZE: 240,
  POLY_MAX_ORDER: 3,
  FOURIER_MIN_TERMS: 1,
  FOURIER_MAX_TERMS: 8,
  OPACITY_MIN: 0,
  OPACITY_MAX: 1,
  RGB_MIN: 0,
  RGB_MAX: 255,
});

export const MODE = Object.freeze({ BROWSE: 'browse', PLOT: 'plot' });
export const TOOL = Object.freeze({ NONE: 'none', ERASER: 'eraser', BOX_SELECT: 'boxSelect' });
export const EXPRESSION_SOURCE = Object.freeze({ MANUAL: 'manual', FITTED: 'fitted', NONE: 'none' });
export const POINT_KIND = Object.freeze({ REAL2: 'real2', REAL3: 'real3', COMPLEX: 'complex' });

export const FIT_TYPE = Object.freeze({
  CONSTANT: 'constant', LINEAR: 'linear', QUADRATIC: 'quadratic', CUBIC: 'cubic',
  ELEMENTARY: 'elementary', INVERSE: 'inverse', IMPLICIT: 'implicit',
  FOURIER: 'fourier', MULTIVARIATE: 'multivariate', COMPLEX: 'complex',
});

export type FitType = (typeof FIT_TYPE)[keyof typeof FIT_TYPE];

/** 需求 7.4 优先级，索引越小优先级越高 */
export const FIT_TYPE_PRIORITY: readonly FitType[] = Object.freeze([
  'constant', 'linear', 'quadratic', 'cubic', 'elementary',
  'inverse', 'implicit', 'fourier', 'multivariate', 'complex',
]);

export const FIT_CONFIDENCE = Object.freeze({ EXACT: 'exact', ACCEPTED: 'accepted', LOW: 'low' });

export const FIT_THRESHOLDS = Object.freeze({
  EPSILON_SCALE: 1e-6,     // ε = EPSILON_SCALE × S
  ACCEPT_NRMSE: 0.01,      // 归一化 RMSE ≤ 1% → 接受
  FAIL_NRMSE: 0.05,        // 全部候选 > 5% → 拟合失败（弹窗三选一）
  REDUNDANCY_MIN: 1,       // 默认值，可被 FitOptions.minRedundancy 覆盖；仅作用于非多项式候选，见 CONTRACT C-1
  LM_MAX_ITER: 50,
  LM_TOL: 1e-10,
});

export const RENDER = Object.freeze({
  POINT_DIAMETER: 8,
  POINT_STROKE: 1.5,
  PICK_TOLERANCE: 8,
  AUTO_MARGIN: 0.10,
  DEFAULT_RANGE: 10,
  LABEL_FONT_MIN: 10,
  LABEL_FONT_MAX: 14,
  ANIM_MS_MIN: 150,
  ANIM_MS_MAX: 250,
  IDLE_REFINE_MS: 150,
});
