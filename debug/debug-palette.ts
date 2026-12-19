// debug/debug-palette.ts — 颜色池 debug 用例（TEST.md §5.2 PAL-01…PAL-07 / CONTRACT.md §6）
// 无参数；从被测源码 import，不复制被测逻辑。随机段使用固定种子 PRNG（可复现）。
import {
  createColorPool,
  acquireColor,
  releaseColor,
  markCustomColor,
  listPalette,
  type ColorPoolState,
} from '../src/core/color/palette';
import { LIMITS } from '../src/core/appMeta';
import { AppError, ERROR_CODE } from '../src/core/errors';

console.log('=== debug-palette ===');

let failCount = 0;

function check(name: string, actual: unknown, expected: unknown, print?: string): void {
  const ok = actual === expected;
  if (!ok) failCount += 1;
  const fmt = (v: unknown): string => (typeof v === 'string' ? `'${v}'` : String(v));
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name}: 实得 ${fmt(actual)}（期望 ${fmt(expected)}）${print !== undefined ? ` ${print}` : ''}`);
}

function checkCond(name: string, cond: boolean, detail: string): void {
  if (!cond) failCount += 1;
  console.log(`  [${cond ? 'OK' : 'FAIL'}] ${name} ${cond ? '' : `—— ${detail}`}`);
}

/** 异常断言：同时校验错误类型（AppError）、code 与消息子串 */
function checkAppError(name: string, fn: () => void, expectedCode: string, messageSubstring: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  const thrown = caught;
  const isAppError = thrown instanceof AppError;
  const code = isAppError ? thrown.code : '(未抛错或非 AppError)';
  const message = thrown instanceof Error ? thrown.message : '(无消息)';
  const ok = isAppError && code === expectedCode && message.includes(messageSubstring);
  if (!ok) failCount += 1;
  console.log(
    `  [${ok ? 'OK' : 'FAIL'}] ${name}: 实得 code=${String(code)}，message='${message}'（期望 code=${expectedCode}，消息含 '${messageSubstring}'）`,
  );
}

// —— 独立重算口径：debug 内自实现 hex → RGB → HSL，不使用被测模块的生成值 ——
function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: parseInt(hex.slice(1, 3), 16) / 255,
    g: parseInt(hex.slice(3, 5), 16) / 255,
    b: parseInt(hex.slice(5, 7), 16) / 255,
  };
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const c = max - min;
  if (c === 0) {
    return { h: 0, s: 0, l };
  }
  const s = c / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) {
    h = 60 * (((g - b) / c) % 6);
  } else if (max === g) {
    h = 60 * ((b - r) / c + 2);
  } else {
    h = 60 * ((r - g) / c + 4);
  }
  if (h < 0) h += 360;
  return { h, s, l };
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHsl(r, g, b);
}

function hueDistance(h1: number, h2: number): number {
  const d = Math.abs(h1 - h2) % 360;
  return d > 180 ? 360 - d : d;
}

/** 固定种子 PRNG（mulberry32），debug 段允许随机数，种子写死保证可复现 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE = listPalette();
const EXHAUSTED_MSG = '调色池已用尽';
const EXTERNAL_COLOR = '#00ff00'; // 池外色（下方先断言其确实不在池内）

console.log('段 1 手工用例:');

// PAL-01
console.log('  PAL-01 色板长度 / 前 32 色互不相同 / 全池格式:');
check('listPalette().length', PALETTE.length, LIMITS.PALETTE_SIZE);
const first32 = PALETTE.slice(0, 32);
check('前 32 色互不相同（Set 去重后长度）', new Set(first32).size, 32);
check('全池 240 色互不相同（Set 去重后长度）', new Set(PALETTE).size, LIMITS.PALETTE_SIZE);
const formatPattern = /^#[0-9a-f]{6}$/;
const formatOkCount = PALETTE.filter((c) => formatPattern.test(c)).length;
check('全池符合 ^#[0-9a-f]{6}$ 的色数', formatOkCount, LIMITS.PALETTE_SIZE);
const firstColor = PALETTE[0];
check('PALETTE[0]（A 段锚点）', firstColor, '#ff0000');

// PAL-02（口径：debug 内独立 hex→RGB→HSL 重算（标准公式，量化到 8bit 后反推），容差 1e-9）
console.log('  PAL-02 相邻可辨约束（全部 239 对，独立 hex→HSL 重算）:');
{
  const EPS = 1e-9;
  let violations = 0;
  let minDh = Number.POSITIVE_INFINITY;
  let minDl = Number.POSITIVE_INFINITY;
  for (let i = 1; i < PALETTE.length; i++) {
    const prevHex = PALETTE[i - 1];
    const curHex = PALETTE[i];
    if (prevHex === undefined || curHex === undefined) {
      violations += 1;
      continue;
    }
    const prev = hexToHsl(prevHex);
    const cur = hexToHsl(curHex);
    const dh = hueDistance(prev.h, cur.h);
    const dl = Math.abs(prev.l - cur.l);
    minDh = Math.min(minDh, dh);
    minDl = Math.min(minDl, dl);
    if (!(dh >= 15 - EPS || dl >= 0.12 - EPS)) {
      violations += 1;
      console.log(`    违反对: idx ${i - 1}→${i} (${prevHex}→${curHex}) ΔH=${dh.toFixed(2)}° ΔL=${dl.toFixed(4)}`);
    }
  }
  check('违反相邻可辨约束的对数', violations, 0);
  checkCond(
    `边界对 31→32 满足约束（ΔH=${hueDistance(hexToHsl(PALETTE[31] ?? '#000000').h, hexToHsl(PALETTE[32] ?? '#000000').h).toFixed(2)}°, ΔL=${Math.abs(hexToHsl(PALETTE[31] ?? '#000000').l - hexToHsl(PALETTE[32] ?? '#000000').l).toFixed(4)}）`,
    (() => {
      const a = hexToHsl(PALETTE[31] ?? '#000000');
      const b = hexToHsl(PALETTE[32] ?? '#000000');
      return hueDistance(a.h, b.h) >= 15 - EPS || Math.abs(a.l - b.l) >= 0.12 - EPS;
    })(),
    '段界 31→32 违反相邻可辨约束',
  );
  checkCond(
    `边界对 159→160 满足约束（ΔH=${hueDistance(hexToHsl(PALETTE[159] ?? '#000000').h, hexToHsl(PALETTE[160] ?? '#000000').h).toFixed(2)}°, ΔL=${Math.abs(hexToHsl(PALETTE[159] ?? '#000000').l - hexToHsl(PALETTE[160] ?? '#000000').l).toFixed(4)}）`,
    (() => {
      const a = hexToHsl(PALETTE[159] ?? '#000000');
      const b = hexToHsl(PALETTE[160] ?? '#000000');
      return hueDistance(a.h, b.h) >= 15 - EPS || Math.abs(a.l - b.l) >= 0.12 - EPS;
    })(),
    '段界 159→160 违反相邻可辨约束',
  );
  console.log(`    最小 |ΔH| = ${minDh.toFixed(2)}°，最小 |ΔL| = ${minDl.toFixed(4)}（重算口径：hex→RGB→HSL 标准公式，8bit 量化反推）`);
}

// PAL-03
console.log('  PAL-03 连续 5 次 acquireColor:');
{
  let pool = createColorPool();
  const colors: string[] = [];
  const indices: number[] = [];
  const nextIndexList: number[] = [];
  for (let n = 0; n < 5; n++) {
    const r = acquireColor(pool);
    pool = r.pool;
    colors.push(r.color);
    indices.push(PALETTE.indexOf(r.color));
    nextIndexList.push(pool.nextIndex);
  }
  console.log(`    分配序列: ${colors.map((c, i) => `${c}(idx ${indices[i] ?? -1})`).join(' → ')}`);
  check('5 色互不相同', new Set(colors).size, 5);
  check('按池索引递增（0,1,2,3,4）', indices.join(','), '0,1,2,3,4');
  check('nextIndex 逐步推进（1,2,3,4,5）', nextIndexList.join(','), '1,2,3,4,5');
}

// PAL-04（口径写死：释放最高连续已分配段尾部 → nextIndex 回卷可取回；释放中间色 → nextIndex 不动、不可取回）
console.log('  PAL-04 releaseColor 后取回（尾部回卷 / 中间不回卷）:');
{
  let pool = createColorPool();
  const tailColors: string[] = [];
  for (let n = 0; n < 5; n++) {
    const r = acquireColor(pool);
    pool = r.pool;
    tailColors.push(r.color);
  }
  const tailColor = tailColors[4];
  pool = releaseColor(pool, tailColor ?? '#000000');
  check('释放尾部色（idx 4）后 nextIndex 回卷', pool.nextIndex, 4);
  const reacquired = acquireColor(pool);
  pool = reacquired.pool;
  check('再次 acquire 取回尾部色', reacquired.color, tailColor);

  let midPool = createColorPool();
  const midColors: string[] = [];
  for (let n = 0; n < 5; n++) {
    const r = acquireColor(midPool);
    midPool = r.pool;
    midColors.push(r.color);
  }
  const midColor = midColors[1];
  midPool = releaseColor(midPool, midColor ?? '#000000');
  check('释放中间色（idx 1）后 nextIndex 不动', midPool.nextIndex, 5);
  const afterMid = acquireColor(midPool);
  midPool = afterMid.pool;
  check('再次 acquire 不取回中间色（分配 idx 5 新色）', afterMid.color, PALETTE[5]);
  checkCond('实得色 ≠ 被释放的中间色', afterMid.color !== midColor, `实得 ${afterMid.color} 应 ≠ ${midColor}`);
}

// PAL-05
console.log('  PAL-05 markCustomColor 后续 acquire 跳过:');
{
  let pool = createColorPool();
  pool = markCustomColor(pool, '#ff0000');
  check("#ff0000 进入 assigned（池内色标记占用）", pool.assigned.includes('#ff0000'), true);
  check('池内改色 nextIndex 不前移', pool.nextIndex, 0);
  const acquired: string[] = [];
  for (let n = 0; n < LIMITS.PALETTE_SIZE - 1; n++) {
    const r = acquireColor(pool);
    pool = r.pool;
    acquired.push(r.color);
  }
  check(`标记后全池可分配色数`, acquired.length, LIMITS.PALETTE_SIZE - 1);
  check('后续 acquire 从不返回 #ff0000', acquired.includes('#ff0000'), false);
  check('首个分配色为跳过 #ff0000 后的下一池色', acquired[0], PALETTE[1]);
}

// PAL-06
console.log('  PAL-06 池耗尽抛 AppError(COLOR_POOL_EXHAUSTED):');
{
  let pool = createColorPool();
  let acquiredCount = 0;
  for (let n = 0; n < LIMITS.PALETTE_SIZE; n++) {
    const r = acquireColor(pool);
    pool = r.pool;
    acquiredCount += 1;
  }
  check('连续 240 次 acquire 成功', acquiredCount, LIMITS.PALETTE_SIZE);
  check('耗尽后 nextIndex', pool.nextIndex, LIMITS.PALETTE_SIZE);
  checkAppError(
    '第 241 次 acquire 抛错（预期 AppError）',
    () => {
      acquireColor(pool);
    },
    ERROR_CODE.COLOR_POOL_EXHAUSTED,
    EXHAUSTED_MSG,
  );
}

// PAL-07
console.log('  PAL-07 池外色手动改色进 customAssigned:');
{
  check('前置：#00ff00 不在色板内（池外色）', PALETTE.includes(EXTERNAL_COLOR), false);
  let pool = createColorPool();
  pool = markCustomColor(pool, EXTERNAL_COLOR);
  check('customAssigned 含 #00ff00', pool.customAssigned.includes(EXTERNAL_COLOR), true);
  check('customAssigned 长度', pool.customAssigned.length, 1);
  check('nextIndex 不受影响', pool.nextIndex, 0);
  check('assigned 不含池外色', pool.assigned.includes(EXTERNAL_COLOR), false);
  const r = acquireColor(pool);
  check('后续 acquire 正常分配且不返回池外色', r.color !== EXTERNAL_COLOR && PALETTE.includes(r.color), true, `实得 ${r.color}`);
}

console.log('段 2 冻结与不可变:');
{
  const pool = createColorPool();
  check('createColorPool 池对象冻结', Object.isFrozen(pool), true);
  check('createColorPool.assigned 冻结', Object.isFrozen(pool.assigned), true);
  check('createColorPool.customAssigned 冻结', Object.isFrozen(pool.customAssigned), true);
  check('listPalette() 冻结', Object.isFrozen(PALETTE), true);

  const before = { assigned: [...pool.assigned], nextIndex: pool.nextIndex, customAssigned: [...pool.customAssigned] };
  const r1 = acquireColor(pool);
  const r2 = markCustomColor(r1.pool, EXTERNAL_COLOR);
  releaseColor(r2, r1.color);
  check('acquire/markCustom/release 后旧快照 assigned 不变', JSON.stringify(pool.assigned), JSON.stringify(before.assigned));
  check('旧快照 nextIndex 不变', pool.nextIndex, before.nextIndex);
  check('旧快照 customAssigned 不变', JSON.stringify(pool.customAssigned), JSON.stringify(before.customAssigned));
  check('acquire 返回新对象（pool !== 入参）', r1.pool !== pool, true);
  check('markCustom 返回新对象', r2 !== r1.pool, true);

  const acq = acquireColor(r2);
  check('acquire 后新快照 assigned 冻结', Object.isFrozen(acq.pool.assigned), true);
  check('acquire 后新快照 customAssigned 冻结', Object.isFrozen(acq.pool.customAssigned), true);
  let threwFrozenWrite = false;
  const assignedLenBefore = acq.pool.assigned.length;
  try {
    (acq.pool.assigned as string[]).push('#123456');
  } catch (e) {
    threwFrozenWrite = e instanceof TypeError;
  }
  check('向冻结 assigned 写入抛 TypeError', threwFrozenWrite, true);
  check('写入探针后 assigned 长度不变', acq.pool.assigned.length, assignedLenBefore);
}

console.log('段 3 异常用例（预期 AppError）:');
{
  const pool = createColorPool();
  checkAppError(
    "releaseColor(pool, 'red') 非法规格",
    () => {
      releaseColor(pool, 'red');
    },
    ERROR_CODE.COLOR_INVALID,
    '颜色格式无效',
  );
  checkAppError(
    "releaseColor(pool, '#FF0000') 大写",
    () => {
      releaseColor(pool, '#FF0000');
    },
    ERROR_CODE.COLOR_INVALID,
    '颜色格式无效',
  );
  checkAppError(
    "releaseColor(pool, '#ff00') 位数不足",
    () => {
      releaseColor(pool, '#ff00');
    },
    ERROR_CODE.COLOR_INVALID,
    '颜色格式无效',
  );
  checkAppError(
    "releaseColor(pool, '#ff00000') 位数超出",
    () => {
      releaseColor(pool, '#ff00000');
    },
    ERROR_CODE.COLOR_INVALID,
    '颜色格式无效',
  );
  checkAppError(
    "markCustomColor(pool, '') 空串",
    () => {
      markCustomColor(pool, '');
    },
    ERROR_CODE.COLOR_INVALID,
    '颜色格式无效',
  );
  check('非法入参后池状态不变（先校验后变更）', pool.assigned.length === 0 && pool.nextIndex === 0, true);
  console.log('  （池耗尽异常已在段 1 PAL-06 覆盖：code + 消息子串双校验）');
}

console.log('段 4 退化与边界:');
{
  // 口径（写死）：release 未分配色值为幂等无操作，不抛错、状态等价
  let pool = createColorPool();
  const acq = acquireColor(pool);
  pool = acq.pool;
  pool = releaseColor(pool, acq.color);
  const niAfterFirst = pool.nextIndex;
  pool = releaseColor(pool, acq.color); // 重复释放同一色
  check('重复 release 已释放色：幂等无操作', pool.assigned.includes(acq.color), false);
  check('重复 release 后 nextIndex 不变', pool.nextIndex, niAfterFirst);
  let pool2 = createColorPool();
  pool2 = releaseColor(pool2, EXTERNAL_COLOR); // 从未分配的池外色
  check('release 从未分配的池外色：幂等无操作', pool2.assigned.length === 0 && pool2.nextIndex === 0, true);

  let pool3 = createColorPool();
  pool3 = markCustomColor(pool3, '#ff0000');
  pool3 = markCustomColor(pool3, '#ff0000'); // 重复 markCustom 同色
  check('重复 markCustomColor 池内同色幂等（assigned 长度 1）', pool3.assigned.length, 1);
  pool3 = markCustomColor(pool3, EXTERNAL_COLOR);
  pool3 = markCustomColor(pool3, EXTERNAL_COLOR);
  check('重复 markCustomColor 池外同色幂等（customAssigned 长度 1）', pool3.customAssigned.length, 1);

  let full = createColorPool();
  let lastColor = '';
  for (let n = 0; n < LIMITS.PALETTE_SIZE; n++) {
    const r = acquireColor(full);
    full = r.pool;
    lastColor = r.color;
  }
  full = releaseColor(full, lastColor);
  const re = acquireColor(full);
  full = re.pool;
  check('分配满 240 后 release 一色再 acquire 成功', re.color, lastColor);
  checkAppError(
    '取回后再 acquire 重新耗尽（预期 AppError）',
    () => {
      acquireColor(full);
    },
    ERROR_CODE.COLOR_POOL_EXHAUSTED,
    EXHAUSTED_MSG,
  );
}

console.log('段 5 随机自洽（600 次操作，固定种子）:');
{
  const rand = mulberry32(20260101);
  let pool: ColorPoolState = createColorPool();
  let totalChecks = 0;
  let passedChecks = 0;
  const opLog: string[] = [];

  const assertInv = (cond: boolean, desc: string): void => {
    totalChecks += 1;
    if (cond) passedChecks += 1;
  };

  for (let step = 0; step < 600; step++) {
    const roll = rand();
    const preAssigned = new Set<string>(pool.assigned);
    const preCustom = new Set<string>(pool.customAssigned);
    let opDesc = '';
    if (roll < 0.45) {
      // acquire
      let acquired: string | null = null;
      let exhausted = false;
      try {
        const r = acquireColor(pool);
        pool = r.pool;
        acquired = r.color;
      } catch (e) {
        exhausted = e instanceof AppError && e.code === ERROR_CODE.COLOR_POOL_EXHAUSTED;
      }
      opDesc = acquired !== null ? `acquire → ${acquired}(idx ${PALETTE.indexOf(acquired)})` : 'acquire → 耗尽抛错';
      if (acquired !== null) {
        assertInv(PALETTE.includes(acquired), 'acquire 色 ∈ listPalette');
        assertInv(!preAssigned.has(acquired) && !preCustom.has(acquired), 'acquire 色 ∉ assigned ∪ customAssigned');
      } else {
        assertInv(exhausted, '耗尽时抛 AppError(COLOR_POOL_EXHAUSTED)');
      }
    } else if (roll < 0.75) {
      // release：随机取一个当前 assigned 色；无 assigned 则跳过（幂等口径）
      const arr = [...pool.assigned];
      if (arr.length > 0) {
        const pick = arr[Math.floor(rand() * arr.length)] ?? '#000000';
        pool = releaseColor(pool, pick);
        opDesc = `release ${pick}`;
      } else {
        opDesc = 'release（空池跳过）';
      }
    } else {
      // markCustom：60% 池内随机色，40% 随机池外格式合法色
      if (rand() < 0.6) {
        const pick = PALETTE[Math.floor(rand() * PALETTE.length)] ?? '#000000';
        pool = markCustomColor(pool, pick);
        opDesc = `markCustom(池内) ${pick}`;
      } else {
        let ext = '#';
        for (let k = 0; k < 6; k++) {
          ext += '0123456789abcdef'[Math.floor(rand() * 16)] ?? '0';
        }
        pool = markCustomColor(pool, ext);
        opDesc = `markCustom(池外) ${ext}`;
      }
    }

    // 不变量：assigned ∪ customAssigned 无重复精确相等色值
    const union = [...pool.assigned, ...pool.customAssigned];
    assertInv(new Set(union).size === union.length, 'assigned ∪ customAssigned 无重复色值');
    // 不变量：nextIndex ∈ [0, 240] 且为整数
    assertInv(Number.isInteger(pool.nextIndex) && pool.nextIndex >= 0 && pool.nextIndex <= LIMITS.PALETTE_SIZE, 'nextIndex ∈ [0, 240] 整数');
    // 不变量：快照冻结
    assertInv(Object.isFrozen(pool) && Object.isFrozen(pool.assigned) && Object.isFrozen(pool.customAssigned), '池快照数组双层冻结');
    // 不变量：assigned 色均 ∈ 色板
    assertInv(pool.assigned.every((c) => PALETTE.includes(c)), 'assigned ⊆ listPalette');

    if (opLog.length < 6) {
      opLog.push(`#${step + 1} ${opDesc}；nextIndex=${pool.nextIndex}，|assigned|=${pool.assigned.length}，|custom|=${pool.customAssigned.length}`);
    }
  }
  console.log(`  随机自洽 600 次操作，不变量断言 ${passedChecks}/${totalChecks} 通过`);
  console.log('  样例操作序列（前 6 步）:');
  for (const line of opLog) {
    console.log(`    ${line}`);
  }
  check('随机段全部不变量通过', passedChecks, totalChecks);
}

console.log('本模块 debug 模式支持参数：无（用例内置）');
if (failCount === 0) {
  console.log('全部断言通过');
} else {
  console.log(`断言失败 ${failCount} 条:`);
  console.log('  见上方 [FAIL] 行清单');
}
