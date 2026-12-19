// src/core/color/palette.ts — 颜色池（需求 8 / API.md §7 / DATA.md §10）
// 纯函数模块：不依赖 DOM / Vue / 随机数 / 时钟；所有函数返回新对象，不修改入参。
import { LIMITS } from '../appMeta';
import { AppError, ERROR_CODE } from '../errors';

/** HSL 色项：h ∈ [0,360) 角度，s/l ∈ [0,1] */
interface Hsl {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

/** 颜色池不可变快照（API.md §7） */
export interface ColorPoolState {
  readonly assigned: readonly string[];
  readonly nextIndex: number;
  readonly customAssigned: readonly string[];
}

const COLOR_PATTERN = /^#[0-9a-f]{6}$/;
/** 相邻可辨约束（DATA.md §10）：|ΔH| ≥ 15° 或 |ΔL| ≥ 0.12 */
const HUE_MIN_DELTA = 15;
const LIGHTNESS_MIN_DELTA = 0.12;

/**
 * A 段（索引 0–31）手工精选 32 色，(H, S, L) 写死列表。
 * 首色 (0, 1.00, 0.50) = #ff0000 纯红锚点；其余沿色相环以 ~11° 步进展开，
 * 明度按低档（0.40–0.42）／高档（0.58–0.62）交替，饱和度 0.80–0.90 高饱和，
 * 保证相邻两色满足 |ΔH| ≥ 15° 或 |ΔL| ≥ 0.12（A[0]→A[1] 靠 ΔH=17°，其余靠 ΔL ≥ 0.15）。
 */
const A_SEGMENT_HSL: readonly Hsl[] = Object.freeze([
  { h: 0, s: 1.0, l: 0.5 },
  { h: 17, s: 0.88, l: 0.42 },
  { h: 28, s: 0.9, l: 0.6 },
  { h: 39, s: 0.84, l: 0.4 },
  { h: 51, s: 0.88, l: 0.62 },
  { h: 62, s: 0.8, l: 0.42 },
  { h: 73, s: 0.9, l: 0.58 },
  { h: 84, s: 0.84, l: 0.4 },
  { h: 96, s: 0.88, l: 0.6 },
  { h: 107, s: 0.8, l: 0.42 },
  { h: 118, s: 0.9, l: 0.58 },
  { h: 129, s: 0.84, l: 0.4 },
  { h: 141, s: 0.88, l: 0.62 },
  { h: 152, s: 0.8, l: 0.42 },
  { h: 163, s: 0.9, l: 0.58 },
  { h: 174, s: 0.84, l: 0.4 },
  { h: 186, s: 0.88, l: 0.6 },
  { h: 197, s: 0.8, l: 0.42 },
  { h: 208, s: 0.9, l: 0.58 },
  { h: 219, s: 0.84, l: 0.4 },
  { h: 231, s: 0.88, l: 0.62 },
  { h: 242, s: 0.8, l: 0.42 },
  { h: 253, s: 0.9, l: 0.58 },
  { h: 264, s: 0.84, l: 0.4 },
  { h: 276, s: 0.88, l: 0.6 },
  { h: 287, s: 0.8, l: 0.42 },
  { h: 298, s: 0.9, l: 0.58 },
  { h: 309, s: 0.84, l: 0.4 },
  { h: 321, s: 0.88, l: 0.62 },
  { h: 332, s: 0.8, l: 0.42 },
  { h: 343, s: 0.9, l: 0.58 },
  { h: 354, s: 0.84, l: 0.4 },
]);

/**
 * B 段（索引 32–159）4 组 (S, L)：色相环等距 32 档（步长 11.25°）× 4 组，
 * 排列为色相优先（index = 32 + 色相档 × 4 + 组号），组间 ΔL ≥ 0.13 保证相邻可辨。
 * C 段（索引 160–239）2 组偏低饱和/明度 (S, L)：色相等距 40 档（步长 9°）× 2 组，
 * 同为色相优先（index = 160 + 色相档 × 2 + 组号），组间 ΔL = 0.17。
 */
const B_SEGMENT_SL: readonly (readonly [number, number])[] = Object.freeze([
  [0.85, 0.55],
  [0.75, 0.42],
  [0.85, 0.65],
  [0.65, 0.3],
]);
const C_SEGMENT_SL: readonly (readonly [number, number])[] = Object.freeze([
  [0.45, 0.45],
  [0.35, 0.28],
]);

/** 环形色相差：min(|h1−h2|, 360−|h1−h2|)，结果 ∈ [0,180] */
function hueDistance(h1: number, h2: number): number {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

/** HSL → #RRGGBB（小写） */
function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp < 1) {
    r = c;
    g = x;
  } else if (hp < 2) {
    r = x;
    g = c;
  } else if (hp < 3) {
    g = c;
    b = x;
  } else if (hp < 4) {
    g = x;
    b = c;
  } else if (hp < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const m = l - c / 2;
  const to255 = (v: number): number => Math.round((v + m) * 255);
  const hex2 = (v: number): string => v.toString(16).padStart(2, '0');
  return `#${hex2(to255(r))}${hex2(to255(g))}${hex2(to255(b))}`;
}

/** 生成三段式 240 色 HSL 序列 */
function buildPaletteEntries(): Hsl[] {
  const entries: Hsl[] = [];
  for (const a of A_SEGMENT_HSL) {
    entries.push(a);
  }
  for (let k = 0; k < 32; k++) {
    for (const [s, l] of B_SEGMENT_SL) {
      entries.push({ h: k * 11.25, s, l });
    }
  }
  for (let k = 0; k < 40; k++) {
    for (const [s, l] of C_SEGMENT_SL) {
      entries.push({ h: k * 9, s, l });
    }
  }
  return entries;
}

/**
 * 生成期自检（DATA.md §10：违反相邻可辨约束 → 编程错误，普通 Error）。
 * 另自检：长度 = LIMITS.PALETTE_SIZE、全池 #RRGGBB 小写格式、全池 240 色互不相同。
 */
function verifyPalette(entries: readonly Hsl[], hexes: readonly string[]): void {
  if (hexes.length !== LIMITS.PALETTE_SIZE) {
    throw new Error(`颜色池自检失败：色数 ${hexes.length} ≠ LIMITS.PALETTE_SIZE ${LIMITS.PALETTE_SIZE}`);
  }
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1];
    const cur = entries[i];
    if (prev === undefined || cur === undefined) {
      throw new Error(`颜色池自检失败：索引 ${i} 缺少色项`);
    }
    const dh = hueDistance(prev.h, cur.h);
    const dl = Math.abs(prev.l - cur.l);
    if (dh < HUE_MIN_DELTA && dl < LIGHTNESS_MIN_DELTA) {
      throw new Error(
        `颜色池自检失败：索引 ${i - 1}→${i}（${hexes[i - 1] ?? '?'}→${hexes[i] ?? '?'}）相邻可辨约束不满足（|ΔH|=${dh}°，|ΔL|=${dl}）`,
      );
    }
  }
  const seen = new Set<string>();
  for (const hex of hexes) {
    if (!COLOR_PATTERN.test(hex)) {
      throw new Error(`颜色池自检失败：色值 ${hex} 不符合 #RRGGBB 小写格式`);
    }
    if (seen.has(hex)) {
      throw new Error(`颜色池自检失败：重复色值 ${hex}`);
    }
    seen.add(hex);
  }
}

function buildPalette(): readonly string[] {
  const entries = buildPaletteEntries();
  const hexes = entries.map((e) => hslToHex(e.h, e.s, e.l));
  verifyPalette(entries, hexes);
  return Object.freeze([...hexes]);
}

/** 模块级唯一色板，import 时构建并自检（构建期即可暴露编程错误） */
const PALETTE: readonly string[] = buildPalette();

/** 校验 color 为 #RRGGBB 六位小写十六进制，非法 → AppError(COLOR_INVALID) */
function assertValidColor(color: string): void {
  if (!COLOR_PATTERN.test(color)) {
    throw new AppError(ERROR_CODE.COLOR_INVALID, '颜色格式无效：需为 #RRGGBB 六位小写十六进制色值', { color });
  }
}

/** color 在色板中的索引；不在色板时返回 -1 */
function paletteIndexOf(color: string): number {
  for (let i = 0; i < PALETTE.length; i++) {
    if (PALETTE[i] === color) {
      return i;
    }
  }
  return -1;
}

/** 构造新的冻结池快照：数组双层冻结（外层数组 + 池对象均冻结） */
function makePool(assigned: readonly string[], nextIndex: number, customAssigned: readonly string[]): ColorPoolState {
  return Object.freeze({
    assigned: Object.freeze([...assigned]),
    nextIndex,
    customAssigned: Object.freeze([...customAssigned]),
  });
}

/** 幂等路径：返回等价新快照（新对象 + 新冻结数组），不修改入参 */
function snapshotPool(pool: ColorPoolState): ColorPoolState {
  return makePool(pool.assigned, pool.nextIndex, pool.customAssigned);
}

/** assigned 中是否存在色板索引 ∈ [lo, hi) 的色值 */
function hasAssignedInIndexRange(assigned: readonly string[], lo: number, hi: number): boolean {
  return assigned.some((c) => {
    const idx = paletteIndexOf(c);
    return idx >= lo && idx < hi;
  });
}

export function listPalette(): readonly string[] {
  return PALETTE;
}

export function createColorPool(): ColorPoolState {
  return makePool([], 0, []);
}

export function acquireColor(pool: ColorPoolState): { pool: ColorPoolState; color: string } {
  // 从 nextIndex 起向后扫，跳过 assigned ∪ customAssigned 中精确相等的色值；不做循环复用
  for (let i = pool.nextIndex; i < LIMITS.PALETTE_SIZE; i++) {
    const candidate = PALETTE[i];
    if (candidate === undefined) {
      continue;
    }
    if (pool.assigned.includes(candidate) || pool.customAssigned.includes(candidate)) {
      continue;
    }
    return {
      pool: makePool([...pool.assigned, candidate], i + 1, pool.customAssigned),
      color: candidate,
    };
  }
  throw new AppError(ERROR_CODE.COLOR_POOL_EXHAUSTED, '调色池已用尽，请先删除部分函数或释放颜色');
}

export function releaseColor(pool: ColorPoolState, color: string): ColorPoolState {
  assertValidColor(color);
  if (!pool.assigned.includes(color)) {
    // 口径（写死）：释放未分配色值为幂等无操作，返回等价新快照
    return snapshotPool(pool);
  }
  const remaining = pool.assigned.filter((c) => c !== color);
  const idx = paletteIndexOf(color);
  let nextIndex = pool.nextIndex;
  // 口径（写死）：释放的是「当前最高连续已分配段」的尾部（其索引之后到 nextIndex 之间
  // 已无 assigned 色）时，nextIndex 回卷到该索引，使下次 acquire 可取回；
  // 释放中间色时 nextIndex 不动。idx ≥ nextIndex 的池内改色占用不受回卷影响。
  if (idx >= 0 && idx < nextIndex && !hasAssignedInIndexRange(remaining, idx, nextIndex)) {
    nextIndex = idx;
  }
  return makePool(remaining, nextIndex, pool.customAssigned);
}

export function markCustomColor(pool: ColorPoolState, color: string): ColorPoolState {
  assertValidColor(color);
  const paletteIdx = paletteIndexOf(color);
  if (paletteIdx >= 0) {
    // 口径（写死）：手动改色为池内色 → 该索引视为被占用，加入 assigned 但不前移 nextIndex；同色重复标记幂等
    if (pool.assigned.includes(color)) {
      return snapshotPool(pool);
    }
    return makePool([...pool.assigned, color], pool.nextIndex, pool.customAssigned);
  }
  // 池外色 → 进入 customAssigned；同色重复标记幂等
  if (pool.customAssigned.includes(color)) {
    return snapshotPool(pool);
  }
  return makePool(pool.assigned, pool.nextIndex, [...pool.customAssigned, color]);
}
