// src/core/errors.ts — AppError + ERROR_CODE，错误码逐字取自 API.md §12
export const ERROR_CODE = Object.freeze({
  EXPR_SYNTAX: 'EXPR_SYNTAX',
  EXPR_UNKNOWN_SYMBOL: 'EXPR_UNKNOWN_SYMBOL',
  COORD_INVALID: 'COORD_INVALID',
  POINTS_INSUFFICIENT: 'POINTS_INSUFFICIENT',
  FIT_FAILED: 'FIT_FAILED',
  LOCK_CONFLICT: 'LOCK_CONFLICT',
  FUNC_LIMIT: 'FUNC_LIMIT',
  IMPORT_CORRUPT: 'IMPORT_CORRUPT',
  IMPORT_VERSION_TOO_NEW: 'IMPORT_VERSION_TOO_NEW',
  IMPORT_PARTIAL: 'IMPORT_PARTIAL',
  COLOR_INVALID: 'COLOR_INVALID',
  RANGE_INVALID: 'RANGE_INVALID',
  COLOR_POOL_EXHAUSTED: 'COLOR_POOL_EXHAUSTED',
  KIND_MIXED: 'KIND_MIXED',
  FIT_OPTION_INVALID: 'FIT_OPTION_INVALID',
});

export type ErrorCode = (typeof ERROR_CODE)[keyof typeof ERROR_CODE];

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly detail?: Readonly<Record<string, unknown>>;

  constructor(code: ErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (detail !== undefined) {
      this.detail = Object.freeze({ ...detail });
    }
  }
}
