// src/core/model/functionUnit.ts — FunctionUnit 纯状态机（唯一真源：API.md §6 + DATA.md §9.1/§9.2）
// 纯函数层：无随机数、无系统时钟、不拟合、不 import core/expr（ARCH §2：model 无跨子域例外）。
// 表达式 normalize / 前缀剥离是 store 层调 core/expr 的职责，本层 source 原样写入 manualExpression。
import type { ExpressionSource, FitMeta, FitOutcome, FitType, RawPoint } from '../fit/types';
import { EXPRESSION_SOURCE, POINT_KIND } from '../appMeta';

// ============================================================
// 类型（API.md §6 逐字段照抄；TEST S-12 例外：UnitTransition.duplicate）
// ============================================================

export interface FunctionUnit {
  readonly id: string;
  readonly color: string; // #RRGGBB
  readonly opacity: number; // 0–1
  readonly visible: boolean;
  readonly manualExpression: string | null;
  readonly fittedExpression: string | null;
  readonly expressionSource: ExpressionSource;
  readonly points: readonly RawPoint[];
  readonly fitLockType: FitType | null;
  readonly fourierTerms: number | null; // 锁定傅里叶时的 K，1–8
  readonly fitMeta: FitMeta | null;
  readonly createdAt: string; // ISO 8601，调用方传入
  readonly order: number;
}

export type UnitEvent =
  | { type: 'submitExpression'; source: string }
  | { type: 'clearExpression' }
  | { type: 'addPoint'; point: RawPoint }
  | { type: 'updatePoint'; id: string; point: RawPoint }
  | { type: 'removePoints'; ids: readonly string[] }
  | { type: 'clearPoints' };

export interface UnitTransition {
  unit: FunctionUnit;
  needsRefit: boolean;
  refitReason: 'points-changed' | null;
  /** 例外（TEST S-12 要求「返回重复标记」）：重复点 addPoint 时为 true；其余事件不写该字段 */
  duplicate?: boolean;
}

/** failed / 锁定冲突期间 store 暂存的待决快照（契约 C-19） */
export interface PendingFit {
  before: FunctionUnit;
  afterPoints: readonly RawPoint[];
  outcome: FitOutcome;
}

// ============================================================
// 内部助手
// ============================================================

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** DATA.md §2.2 重复判定：kind 相同且该 kind 全部数值分量 === 相等 */
function sameKindComponents(a: RawPoint, b: RawPoint): boolean {
  if (a.kind !== b.kind) return false;
  if (a.x !== b.x || a.y !== b.y) return false;
  if (a.kind === POINT_KIND.REAL3) return a.z === b.z;
  if (a.kind === POINT_KIND.COMPLEX) return a.wRe === b.wRe && a.wIm === b.wIm;
  return true; // real2：x、y 已比完
}

/** clearPoints / 清空型 removePoints 的回落口径：manual > fitted > none */
function fallbackSource(unit: Pick<FunctionUnit, 'manualExpression' | 'fittedExpression'>): ExpressionSource {
  if (unit.manualExpression !== null) return EXPRESSION_SOURCE.MANUAL;
  if (unit.fittedExpression !== null) return EXPRESSION_SOURCE.FITTED;
  return EXPRESSION_SOURCE.NONE;
}

function freezeUnit(unit: FunctionUnit): FunctionUnit {
  return Object.freeze(unit);
}

// ============================================================
// 1. createFunctionUnit
// ============================================================

export function createFunctionUnit(id: string, color: string, createdAt: string, order: number): FunctionUnit {
  if (typeof id !== 'string' || id.length === 0) {
    throw new RangeError(`函数单元创建无效：id 必须为非空字符串，实得 ${String(id)}`);
  }
  if (typeof color !== 'string' || color.length === 0) {
    throw new RangeError(`函数单元创建无效：color 必须为非空字符串，实得 ${String(color)}`);
  }
  if (typeof createdAt !== 'string' || createdAt.length === 0) {
    throw new RangeError(`函数单元创建无效：createdAt 必须为非空字符串，实得 ${String(createdAt)}`);
  }
  if (typeof order !== 'number' || !Number.isFinite(order)) {
    throw new RangeError(`函数单元创建无效：order 必须为有限数，实得 ${String(order)}`);
  }
  return freezeUnit({
    id,
    color,
    opacity: 1,
    visible: true,
    manualExpression: null,
    fittedExpression: null,
    expressionSource: EXPRESSION_SOURCE.NONE,
    points: Object.freeze([]),
    fitLockType: null,
    fourierTerms: null,
    fitMeta: null,
    createdAt,
    order,
  });
}

// ============================================================
// 2. applyUnitEvent — 纯状态机
// ============================================================

export function applyUnitEvent(unit: FunctionUnit, event: UnitEvent): UnitTransition {
  // 入口防御：先类型后内容
  if (!isRecord(unit)) {
    throw new RangeError(`函数单元无效：实得 ${String(unit)}`);
  }
  if (!isRecord(event) || typeof event.type !== 'string') {
    throw new RangeError(`事件无效：实得 ${String(event)}`);
  }

  switch (event.type) {
    case 'submitExpression': {
      const source: unknown = (event as { source?: unknown }).source;
      if (typeof source !== 'string' || source.trim().length === 0) {
        throw new RangeError(`表达式提交无效：source 必须为非空白字符串，实得 ${String(source)}`);
      }
      // source 原样写入（本层不做前缀剥离 / normalize）
      return {
        unit: freezeUnit({
          ...unit,
          manualExpression: source,
          expressionSource: EXPRESSION_SOURCE.MANUAL,
        }),
        needsRefit: false,
        refitReason: null,
      };
    }

    case 'clearExpression': {
      return {
        unit: freezeUnit({
          ...unit,
          manualExpression: null,
          expressionSource: unit.fittedExpression !== null ? EXPRESSION_SOURCE.FITTED : EXPRESSION_SOURCE.NONE,
        }),
        needsRefit: false,
        refitReason: null,
      };
    }

    case 'addPoint': {
      const point: unknown = (event as { point?: unknown }).point;
      if (!isRecord(point)) {
        throw new RangeError(`点位数据无效：point 必须为对象，实得 ${String(point)}`);
      }
      const pid = point.id;
      if (typeof pid !== 'string' || pid.length === 0) {
        throw new RangeError(`点位数据无效：id 必须为非空字符串，实得 ${String(pid)}`);
      }
      const kind = point.kind;
      if (kind !== POINT_KIND.REAL2 && kind !== POINT_KIND.REAL3 && kind !== POINT_KIND.COMPLEX) {
        throw new RangeError(`点位数据无效：kind 必须为 ${POINT_KIND.REAL2}/${POINT_KIND.REAL3}/${POINT_KIND.COMPLEX} 之一，实得 ${String(kind)}`);
      }
      const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
      if (!isNum(point.x) || !isNum(point.y)) {
        throw new RangeError(`点位数据无效：x/y 必须为有限数（kind=${String(kind)}），实得 x=${String(point.x)}, y=${String(point.y)}`);
      }
      if (kind === POINT_KIND.REAL3 && !isNum(point.z)) {
        throw new RangeError(`点位数据无效：real3 点必须含有限 z，实得 z=${String(point.z)}`);
      }
      if (kind === POINT_KIND.COMPLEX && (!isNum(point.wRe) || !isNum(point.wIm))) {
        throw new RangeError(`点位数据无效：complex 点必须含有限 wRe/wIm，实得 wRe=${String(point.wRe)}, wIm=${String(point.wIm)}`);
      }

      const validPoint = point as unknown as RawPoint;
      // DATA §2.2 重复判定 → S-12：原引用不变 + duplicate 标记
      for (const existing of unit.points) {
        if (sameKindComponents(existing, validPoint)) {
          return { unit, needsRefit: false, refitReason: null, duplicate: true };
        }
      }
      return {
        unit: freezeUnit({ ...unit, points: Object.freeze([...unit.points, validPoint]) }),
        needsRefit: true,
        refitReason: 'points-changed',
      };
    }

    case 'updatePoint': {
      const uid = (event as { id?: unknown }).id;
      if (typeof uid !== 'string' || uid.length === 0) {
        throw new RangeError(`点位更新无效：id 必须为非空字符串，实得 ${String(uid)}`);
      }
      const point: unknown = (event as { point?: unknown }).point;
      if (!isRecord(point)) {
        throw new RangeError(`点位数据无效：point 必须为对象，实得 ${String(point)}`);
      }
      const idx = unit.points.findIndex((p) => p.id === uid);
      if (idx === -1) {
        throw new RangeError(`点位更新无效：未找到 id ${uid}`);
      }
      const validPoint = point as unknown as RawPoint;
      const idxFound: number = idx;
      return {
        unit: freezeUnit({
          ...unit,
          // 数组其余元素引用保持（结构共享）
          points: Object.freeze(unit.points.map((p, i) => (i === idxFound ? validPoint : p))),
        }),
        needsRefit: true,
        refitReason: 'points-changed',
      };
    }

    case 'removePoints': {
      const ids: unknown = (event as { ids?: unknown }).ids;
      if (!Array.isArray(ids) || ids.length === 0) {
        throw new RangeError(`点位删除无效：ids 必须为非空字符串数组，实得 ${String(ids)}`);
      }
      for (const id of ids) {
        if (typeof id !== 'string' || id.length === 0) {
          throw new RangeError(`点位删除无效：ids 必须为非空字符串数组，实得含 ${String(id)}`);
        }
      }
      const idSet = new Set<string>(ids as string[]);
      // 先全部校验通过才修改（非法操作绝不产生部分修改）
      const missing: string[] = [];
      for (const id of idSet) {
        if (!unit.points.some((p) => p.id === id)) missing.push(id);
      }
      if (missing.length > 0) {
        throw new RangeError(`点位删除无效：未找到 id ${missing.join(', ')}`);
      }
      const kept = unit.points.filter((p) => !idSet.has(p.id));
      if (kept.length > 0) {
        return {
          unit: freezeUnit({ ...unit, points: Object.freeze(kept) }),
          needsRefit: true,
          refitReason: 'points-changed',
        };
      }
      // 清空 → 与 clearPoints 相同的回落口径
      return {
        unit: freezeUnit({
          ...unit,
          points: Object.freeze([]),
          expressionSource: fallbackSource(unit),
        }),
        needsRefit: false,
        refitReason: null,
      };
    }

    case 'clearPoints': {
      return {
        unit: freezeUnit({
          ...unit,
          points: Object.freeze([]),
          expressionSource: fallbackSource(unit),
        }),
        needsRefit: false,
        refitReason: null,
      };
    }

    default: {
      throw new RangeError(`事件无效：未知事件类型 ${String((event as { type?: unknown }).type)}`);
    }
  }
}

// ============================================================
// 3. applyFitOutcome — 拟合结果写回（纯函数）
// ============================================================

export function applyFitOutcome(unit: FunctionUnit, outcome: FitOutcome): FunctionUnit {
  if (!isRecord(unit)) {
    throw new RangeError(`函数单元无效：实得 ${String(unit)}`);
  }
  if (!isRecord(outcome)) {
    throw new RangeError(`拟合结果无效：outcome 必须为对象，实得 ${String(outcome)}`);
  }
  const status: unknown = outcome.status;
  if (status !== 'ok' && status !== 'low' && status !== 'failed') {
    throw new RangeError(`拟合结果无效：status 必须为 ok/low/failed 之一，实得 ${String(status)}`);
  }

  if (status === 'failed') {
    // 原样返回入参 unit（同一引用 ===），不写回任何字段；PendingFit / 压栈是 store 层职责
    return unit;
  }
  // status === 'ok' | 'low'：两套表达式独立存在互不覆盖（manualExpression / points 不动）
  const meta = (outcome as { meta: FitMeta }).meta;
  return freezeUnit({
    ...unit,
    fittedExpression: meta.expression,
    fitMeta: meta,
    expressionSource: EXPRESSION_SOURCE.FITTED,
  });
}
