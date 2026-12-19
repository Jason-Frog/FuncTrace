// src/core/fit/preprocess.ts — T2.1 预处理：防御 → 非有限过滤 → kind 一致性 → 去重 → 排序 → 四尺度 → 归一化参数
// 步骤顺序写死（DATA.md §3）；scaleFor 映射见契约 C-18；core 不依赖 DOM/Vue/随机数/时钟。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { AppError, ERROR_CODE } from '../errors';
import type { FitType, PointKind, Preprocessed, RawPoint } from './types';

/** 该 kind 的全部数值分量；real3 缺 z / complex 缺 wRe、wIm / 未知 kind 记 NaN → 走非有限过滤（DATA.md §3 注记） */
function componentsOf(p: RawPoint): number[] {
  switch (p.kind) {
    case POINT_KIND.REAL2:
      return [p.x, p.y];
    case POINT_KIND.REAL3:
      return [p.x, p.y, p.z ?? Number.NaN];
    case POINT_KIND.COMPLEX:
      return [p.x, p.y, p.wRe ?? Number.NaN, p.wIm ?? Number.NaN];
    default:
      return [Number.NaN];
  }
}

/** 重复点判定键：kind 相同且该 kind 全部数值分量 === 相等（DATA.md §2.2）。数字字符串化后不含 '|'，安全 */
function dedupeKey(p: RawPoint): string {
  return `${p.kind}|${componentsOf(p)
    .map((v) => String(v))
    .join('|')}`;
}

/** 排序全序（DATA.md §2.3）：主键 x 升序 → 次键 y 升序 → 次键 id 字典序升序 */
function comparePoints(a: RawPoint, b: RawPoint): number {
  if (a.x !== b.x) return a.x - b.x;
  if (a.y !== b.y) return a.y - b.y;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function absMaxOf(vals: readonly number[]): number {
  let m = 0;
  for (const v of vals) {
    const a = Math.abs(v);
    if (a > m) m = a;
  }
  return m;
}

/**
 * 预处理入口（DATA.md §3，步骤顺序固定，错误类型可断言）：
 * ① !Array.isArray → AppError(COORD_INVALID)；② 非有限分量过滤记 dropped；
 * ③ ≥2 种 kind → AppError(KIND_MIXED)；④ 去重记 duplicates（保留首次出现）；
 * ⑤ 排序全序；⑥ 四尺度 + 极差；⑦ cx = mean(x)、sx = max|x − cx|。
 */
export function preprocess(points: readonly RawPoint[]): Preprocessed {
  // ① 类型防御
  if (!Array.isArray(points)) {
    throw new AppError(ERROR_CODE.COORD_INVALID, '点集数据非法：points 必须是点数组');
  }

  // ② 非有限值过滤（任一分量 !Number.isFinite 的点丢弃并记入 dropped，不静默丢弃）
  const dropped: { id: string; reason: 'non-finite' }[] = [];
  const finite: RawPoint[] = [];
  for (const p of points) {
    const isObj = typeof p === 'object' && p !== null;
    const comps = isObj ? componentsOf(p) : null;
    if (comps === null || comps.some((v) => !Number.isFinite(v))) {
      dropped.push({ id: isObj ? p.id : String(p), reason: 'non-finite' });
    } else {
      finite.push(p);
    }
  }

  // ③ kind 一致性（契约 C-5：同一函数单元内所有点 kind 必须一致）
  const kindSet = new Set<PointKind>();
  for (const p of finite) kindSet.add(p.kind);
  if (kindSet.size >= 2) {
    const kinds = [...kindSet];
    throw new AppError(
      ERROR_CODE.KIND_MIXED,
      `同一函数内的点必须属于同一数据类型：检测到 ${kindSet.size} 种（${kinds.join('、')}）`,
      { kinds },
    );
  }
  // 口径写死：空集（或全部被过滤）时 kind 记 'real2'（无点可判，取默认 kind）
  const kind: PointKind = kindSet.values().next().value ?? POINT_KIND.REAL2;

  // ④ 去重：保留首次出现（DATA.md §2.2）
  const seen = new Set<string>();
  const unique: RawPoint[] = [];
  const duplicates: string[] = [];
  for (const p of finite) {
    const key = dedupeKey(p);
    if (seen.has(key)) {
      duplicates.push(p.id);
    } else {
      seen.add(key);
      unique.push(p);
    }
  }

  // ⑤ 排序全序（DATA.md §2.3）
  const sorted = [...unique].sort(comparePoints);

  // ⑥ 四尺度 + 极差；⑦ 归一化参数
  const xs = sorted.map((p) => p.x);
  const ys = sorted.map((p) => p.y);
  const scaleX = Math.max(1, absMaxOf(xs));
  const scaleY = Math.max(1, absMaxOf(ys));
  const scaleZ = kind === POINT_KIND.REAL3 ? Math.max(1, absMaxOf(sorted.map((p) => p.z ?? Number.NaN))) : 1;
  const scaleW =
    kind === POINT_KIND.COMPLEX
      ? Math.max(
          1,
          absMaxOf(
            sorted.flatMap((p) => [Math.abs(p.wRe ?? Number.NaN), Math.abs(p.wIm ?? Number.NaN)]),
          ),
        )
      : 1;

  // 口径写死：空集时 xMin = xMax = yMin = yMax = 0、cx = 0（无点可平均，sx 随之为 0）；
  // 四尺度公式 max(1, max|·|) 对空集自然为 1。
  const empty = sorted.length === 0;
  const xMin = empty ? 0 : xs.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const xMax = empty ? 0 : xs.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  const yMin = empty ? 0 : ys.reduce((m, v) => Math.min(m, v), Number.POSITIVE_INFINITY);
  const yMax = empty ? 0 : ys.reduce((m, v) => Math.max(m, v), Number.NEGATIVE_INFINITY);
  const cx = empty ? 0 : xs.reduce((s, v) => s + v, 0) / sorted.length;
  const sx = empty ? 0 : absMaxOf(xs.map((v) => v - cx));

  return Object.freeze({
    points: Object.freeze([...sorted]),
    n: sorted.length,
    kind,
    scaleX,
    scaleY,
    scaleZ,
    scaleW,
    xMin,
    xMax,
    xRange: xMax - xMin,
    yMin,
    yMax,
    yRange: yMax - yMin,
    cx,
    sx,
    dropped: Object.freeze(dropped.map((d) => Object.freeze({ ...d }))),
    duplicates: Object.freeze([...duplicates]),
  });
}

/** 按候选类型取因变量尺度（契约 C-18）；只在 fitPoints 主流程调用 */
export function scaleFor(type: FitType, p: Preprocessed): number {
  switch (type) {
    case FIT_TYPE.CONSTANT:
    case FIT_TYPE.LINEAR:
    case FIT_TYPE.QUADRATIC:
    case FIT_TYPE.CUBIC:
    case FIT_TYPE.ELEMENTARY:
    case FIT_TYPE.FOURIER:
      return p.scaleY;
    case FIT_TYPE.INVERSE:
      return p.scaleX;
    case FIT_TYPE.IMPLICIT:
      return Math.max(p.scaleX, p.scaleY);
    case FIT_TYPE.MULTIVARIATE:
      return p.scaleZ;
    case FIT_TYPE.COMPLEX:
      return p.scaleW;
  }
}
