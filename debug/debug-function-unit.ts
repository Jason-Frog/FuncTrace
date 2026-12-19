// debug/debug-function-unit.ts — T5.1 FunctionUnit 状态机验收脚本（TEST.md §5.1 S-01…S-12）
// 无参数，用例与期望值内置；FitOutcome 夹具手工构造；错误类型预期 RangeError（core/model 入参防御口径）。
import type { FitMeta, FitOutcome, RawPoint } from '../src/core/fit/types';
import { EXPRESSION_SOURCE, POINT_KIND } from '../src/core/appMeta';
import { applyFitOutcome, applyUnitEvent, createFunctionUnit } from '../src/core/model/functionUnit';

console.log('=== debug-function-unit ===');

let failCount = 0;
const failureList: string[] = [];

function report(name: string, ok: boolean, detail: string): void {
  if (!ok) {
    failCount += 1;
    failureList.push(`${name} — ${detail}`);
  }
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name} ${detail}`);
}

/** 离散断言：=== */
function eqCheck(name: string, input: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected;
  report(name, ok, `输入 ${input} 实得 ${String(actual)}（期望 ${String(expected)}，===）`);
}

/** 异常断言：RangeError + 消息子串双校验 */
function errCheck(name: string, input: string, msgSub: string, fn: () => void): void {
  let thrown: unknown;
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    thrown = e;
  }
  if (!threw) {
    report(name, false, `输入 ${input} 未抛错（期望 RangeError，消息含 '${msgSub}'）`);
    return;
  }
  const isRange = thrown instanceof RangeError;
  const msg = thrown instanceof Error ? thrown.message : String(thrown);
  const ok = isRange && msg.includes(msgSub);
  report(
    name,
    ok,
    `输入 ${input} 实得 ${isRange ? 'RangeError' : thrown instanceof Error ? thrown.name : typeof thrown}(msg='${msg}')（期望 RangeError 且消息含 '${msgSub}'）`,
  );
}

/** noUncheckedIndexedAccess 安全取元素 */
function at<T>(arr: readonly T[], i: number): T | undefined {
  return arr[i];
}

/** 数组逐项 === 断言（只比元素，引用相同与否由调用处单独断言） */
function arrCheck(name: string, actual: readonly unknown[], expected: readonly unknown[]): void {
  const lenOk = actual.length === expected.length;
  let itemOk = lenOk;
  let itemDetail = `长度 ${actual.length} !== ${expected.length}`;
  if (lenOk) {
    itemDetail = '';
    for (let i = 0; i < actual.length; i++) {
      const a = at(actual, i);
      const e = at(expected, i);
      if (a !== e) {
        itemOk = false;
        itemDetail = `索引 ${i} 不等`;
        break;
      }
    }
  }
  report(name, itemOk, `逐项${itemOk ? '' : `不（${itemDetail}）`}相等（长度 ${actual.length}）`);
}

// ============================================================
// 夹具
// ============================================================

function makeUnit(): ReturnType<typeof createFunctionUnit> {
  return createFunctionUnit('f1', '#FF0000', '2026-01-01T00:00:00.000Z', 0);
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

const okMeta: FitMeta = {
  type: 'linear',
  order: 1,
  terms: null,
  template: null,
  coefficients: [
    { name: 'a', value: 2 },
    { name: 'b', value: 1 },
  ],
  r2: 1,
  nrmse: 0,
  maxResidual: 0,
  domain: { xMin: null, xMax: null, yMin: null, yMax: null },
  expression: 'x*2+1',
  notes: [],
  confidence: 'accepted',
  pointCount: 2,
  scale: 1,
  epsilon: 1e-6,
};

const lowMeta: FitMeta = { ...okMeta, confidence: 'low' };

const okOutcome: FitOutcome = { status: 'ok', meta: okMeta, candidates: [] };
const lowOutcome: FitOutcome = { status: 'low', meta: lowMeta, candidates: [] };
const failedOutcome: FitOutcome = { status: 'failed', best: null, candidates: [], reason: 'all-over-threshold' };

// ============================================================
// 一、S-01…S-12 状态机用例
// ============================================================
console.log('\n一、状态机用例（S-01…S-12）:');

// --- S-01 未拟合 + submitExpression → 仅手动 ---
{
  const u = applyUnitEvent(makeUnit(), { type: 'submitExpression', source: 'y = x + 1' }).unit;
  eqCheck('S-01 manualExpression 原样写入', "submitExpression('y = x + 1')", u.manualExpression, 'y = x + 1');
  eqCheck('S-01 expressionSource = manual', 'submitExpression', u.expressionSource, 'manual');
  const t = applyUnitEvent(makeUnit(), { type: 'submitExpression', source: 'y = x + 1' });
  eqCheck('S-01 needsRefit = false', 'submitExpression', t.needsRefit, false);
  eqCheck('S-01 refitReason = null', 'submitExpression', t.refitReason, null);
  eqCheck('S-01 fittedExpression 不动 = null', 'submitExpression', u.fittedExpression, null);
  eqCheck('S-01 points.length = 0', 'submitExpression', u.points.length, 0);
}

// --- S-02 未拟合 + addPoint → 仅点集 ---
{
  const u0 = makeUnit();
  const t = applyUnitEvent(u0, { type: 'addPoint', point: real2('p1', 1, 2) });
  eqCheck('S-02 points.length = 1', 'addPoint(1,2)', t.unit.points.length, 1);
  eqCheck('S-02 needsRefit = true', 'addPoint', t.needsRefit, true);
  eqCheck('S-02 refitReason = points-changed', 'addPoint', t.refitReason, 'points-changed');
  eqCheck('S-02 expressionSource = none', 'addPoint', t.unit.expressionSource, 'none');
  eqCheck("S-02 不写 duplicate 字段", 'addPoint', 'duplicate' in t, false);
  const p = at(t.unit.points, 0);
  eqCheck('S-02 新点 id', 'addPoint(1,2)', p?.id ?? '(空)', 'p1');
  eqCheck('S-02 原单元 points 引用不同（新数组）', 'addPoint', u0.points === t.unit.points, false);
}

// --- S-03 仅手动 + addPoint → 共存，不重新拟合标记为需要重拟合 ---
{
  const uManual = applyUnitEvent(makeUnit(), { type: 'submitExpression', source: 'y = x + 1' }).unit;
  const t = applyUnitEvent(uManual, { type: 'addPoint', point: real2('p1', 1, 2) });
  eqCheck('S-03 manual 保留', 'manual+addPoint', t.unit.manualExpression, 'y = x + 1');
  eqCheck('S-03 expressionSource = manual', 'manual+addPoint', t.unit.expressionSource, 'manual');
  eqCheck('S-03 needsRefit = true（点变了）', 'manual+addPoint', t.needsRefit, true);
  eqCheck('S-03 refitReason = points-changed', 'manual+addPoint', t.refitReason, 'points-changed');
}

// --- S-04 仅点集 + submitExpression → 共存，不重新拟合 ---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  u = applyFitOutcome(u, okOutcome);
  const pointsBefore = u.points;
  eqCheck('S-04 前置 fittedExpression = x*2+1', '预置 ok 拟合', u.fittedExpression, 'x*2+1');
  const t = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x*3' });
  eqCheck('S-04 fittedExpression 保留', 'points+submit', t.unit.fittedExpression, 'x*2+1');
  eqCheck('S-04 expressionSource = manual', 'points+submit', t.unit.expressionSource, 'manual');
  eqCheck('S-04 needsRefit = false', 'points+submit', t.needsRefit, false);
  eqCheck('S-04 points 引用相同', 'points+submit', t.unit.points === pointsBefore, true);
  arrCheck('S-04 points 逐项 ===', [...t.unit.points], [...pointsBefore]);
}

// --- S-05 共存 + submitExpression 改写 manual ---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x + 1' }).unit;
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  u = applyFitOutcome(u, okOutcome);
  const pointsBefore = u.points;
  const manualBefore = u.manualExpression;
  const t = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x*5' });
  eqCheck('S-05 needsRefit = false', 'coexist+submit', t.needsRefit, false);
  eqCheck('S-05 points 引用相同', 'coexist+submit', t.unit.points === pointsBefore, true);
  arrCheck('S-05 points 逐项 === 不变', [...t.unit.points], [...pointsBefore]);
  eqCheck('S-05 manual 更新', 'coexist+submit', t.unit.manualExpression, 'y = x*5');
  eqCheck('S-05 manual 旧值不同（确有改写）', 'coexist+submit', t.unit.manualExpression === manualBefore, false);
  eqCheck('S-05 fitted 保留', 'coexist+submit', t.unit.fittedExpression, 'x*2+1');
}

// --- S-06 共存 + addPoint + removePoints（非清空）---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x + 1' }).unit;
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  u = applyFitOutcome(u, okOutcome);
  const t1 = applyUnitEvent(u, { type: 'addPoint', point: real2('p2', 2, 4) });
  eqCheck('S-06 addPoint needsRefit = true', 'coexist+addPoint', t1.needsRefit, true);
  eqCheck('S-06 addPoint manual 不变', 'coexist+addPoint', t1.unit.manualExpression, 'y = x + 1');
  eqCheck('S-06 addPoint points.length = 2', 'coexist+addPoint', t1.unit.points.length, 2);
  const t2 = applyUnitEvent(t1.unit, { type: 'removePoints', ids: ['p1'] });
  eqCheck('S-06 removePoints needsRefit = true', 'removePoints[p1]', t2.needsRefit, true);
  eqCheck('S-06 removePoints manual 不变', 'removePoints[p1]', t2.unit.manualExpression, 'y = x + 1');
  eqCheck('S-06 removePoints 长度减 1', 'removePoints[p1]', t2.unit.points.length, 1);
  eqCheck('S-06 removePoints 剩余点 id = p2', 'removePoints[p1]', at(t2.unit.points, 0)?.id ?? '(空)', 'p2');
}

// --- S-07 共存 + clearExpression → 回落 fitted ---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x + 1' }).unit;
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  u = applyFitOutcome(u, okOutcome);
  const t = applyUnitEvent(u, { type: 'clearExpression' });
  eqCheck('S-07 manual = null', 'coexist+clearExpr', t.unit.manualExpression, null);
  eqCheck('S-07 expressionSource = fitted', 'coexist+clearExpr', t.unit.expressionSource, 'fitted');
  eqCheck('S-07 needsRefit = false', 'coexist+clearExpr', t.needsRefit, false);
  eqCheck('S-07 fitted 保留', 'coexist+clearExpr', t.unit.fittedExpression, 'x*2+1');
}

// --- S-08 共存 + clearPoints → manual 保留（含 fitted-only 变体）---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x + 1' }).unit;
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  u = applyFitOutcome(u, okOutcome);
  const t = applyUnitEvent(u, { type: 'clearPoints' });
  eqCheck('S-08 points.length = 0', 'coexist+clearPoints', t.unit.points.length, 0);
  eqCheck('S-08 manual 保留', 'coexist+clearPoints', t.unit.manualExpression, 'y = x + 1');
  eqCheck('S-08 expressionSource = manual', 'coexist+clearPoints', t.unit.expressionSource, 'manual');
  eqCheck('S-08 needsRefit = false', 'coexist+clearPoints', t.needsRefit, false);

  // 变体：fitted-only（manual=null）+ clearPoints → fitted（仍渲染拟合）
  let uFittedOnly = makeUnit();
  uFittedOnly = applyUnitEvent(uFittedOnly, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  uFittedOnly = applyFitOutcome(uFittedOnly, okOutcome);
  eqCheck('S-08 变体前置 expressionSource = fitted', 'fitted-only 预置', uFittedOnly.expressionSource, 'fitted');
  eqCheck('S-08 变体前置 manual = null', 'fitted-only 预置', uFittedOnly.manualExpression, null);
  const tF = applyUnitEvent(uFittedOnly, { type: 'clearPoints' });
  eqCheck('S-08 变体 expressionSource = fitted（仍渲染拟合）', 'fitted-only+clearPoints', tF.unit.expressionSource, 'fitted');
  eqCheck('S-08 变体 needsRefit = false', 'fitted-only+clearPoints', tF.needsRefit, false);
}

// --- S-09 仅手动 + clearExpression → 回未拟合 ---
{
  const uManual = applyUnitEvent(makeUnit(), { type: 'submitExpression', source: 'y = x + 1' }).unit;
  const t = applyUnitEvent(uManual, { type: 'clearExpression' });
  eqCheck('S-09 manual = null', 'manual+clearExpr', t.unit.manualExpression, null);
  eqCheck('S-09 expressionSource = none（回未拟合）', 'manual+clearExpr', t.unit.expressionSource, 'none');
  eqCheck('S-09 needsRefit = false', 'manual+clearExpr', t.needsRefit, false);
}

// --- S-10 仅点集 + clearPoints → 回未拟合 ---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  const t = applyUnitEvent(u, { type: 'clearPoints' });
  eqCheck('S-10 expressionSource = none（回未拟合）', 'points+clearPoints', t.unit.expressionSource, 'none');
  eqCheck('S-10 needsRefit = false', 'points+clearPoints', t.needsRefit, false);
  eqCheck('S-10 refitReason = null', 'points+clearPoints', t.refitReason, null);
}

// --- S-11 applyFitOutcome：failed 原引用返回；ok/low 写回 ---
{
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  u = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x + 1' }).unit;
  const pointsBefore = u.points;

  // failed：返回值 === 入参 unit（引用同一），逐字段不变
  const afterFailed = applyFitOutcome(u, failedOutcome);
  eqCheck('S-11 failed 返回值 === 入参 unit（引用同一）', 'applyFitOutcome(failed)', afterFailed === u, true);
  eqCheck('S-11 failed points 引用不变', 'applyFitOutcome(failed)', afterFailed.points === pointsBefore, true);
  eqCheck('S-11 failed fittedExpression 不变 = null', 'applyFitOutcome(failed)', afterFailed.fittedExpression, null);
  eqCheck('S-11 failed fitMeta 不变 = null', 'applyFitOutcome(failed)', afterFailed.fitMeta, null);
  eqCheck('S-11 failed expressionSource 不变 = manual', 'applyFitOutcome(failed)', afterFailed.expressionSource, 'manual');

  // ok 写回
  const afterOk = applyFitOutcome(u, okOutcome);
  eqCheck('S-11 ok fittedExpression = meta.expression', 'applyFitOutcome(ok)', afterOk.fittedExpression, okMeta.expression);
  eqCheck('S-11 ok fitMeta === meta（同引用）', 'applyFitOutcome(ok)', afterOk.fitMeta === okMeta, true);
  eqCheck('S-11 ok expressionSource = fitted', 'applyFitOutcome(ok)', afterOk.expressionSource, 'fitted');
  eqCheck('S-11 ok manualExpression 不变', 'applyFitOutcome(ok)', afterOk.manualExpression, 'y = x + 1');
  eqCheck('S-11 ok points 引用不变', 'applyFitOutcome(ok)', afterOk.points === pointsBefore, true);

  // low 写回
  const afterLow = applyFitOutcome(u, lowOutcome);
  eqCheck('S-11 low fittedExpression = meta.expression', 'applyFitOutcome(low)', afterLow.fittedExpression, lowMeta.expression);
  eqCheck('S-11 low fitMeta === meta（同引用）', 'applyFitOutcome(low)', afterLow.fitMeta === lowMeta, true);
  eqCheck('S-11 low expressionSource = fitted', 'applyFitOutcome(low)', afterLow.expressionSource, 'fitted');
  eqCheck('S-11 low manualExpression 不变', 'applyFitOutcome(low)', afterLow.manualExpression, 'y = x + 1');
}

// --- S-12 重复点 addPoint ---
{
  const u0 = makeUnit();
  const t1 = applyUnitEvent(u0, { type: 'addPoint', point: real2('p1', 1, 2) });
  const pointsAfterFirst = t1.unit.points;
  const t2 = applyUnitEvent(t1.unit, { type: 'addPoint', point: real2('p2', 1, 2) });
  eqCheck('S-12 第二次 duplicate = true', 'addPoint(1,2)×2', t2.duplicate, true);
  eqCheck('S-12 points.length = 1', 'addPoint(1,2)×2', t2.unit.points.length, 1);
  eqCheck('S-12 needsRefit = false', 'addPoint(1,2)×2', t2.needsRefit, false);
  eqCheck('S-12 refitReason = null', 'addPoint(1,2)×2', t2.refitReason, null);
  eqCheck('S-12 points 引用不变（原引用返回）', 'addPoint(1,2)×2', t2.unit.points === pointsAfterFirst, true);
  eqCheck('S-12 unit 引用不变', 'addPoint(1,2)×2', t2.unit === t1.unit, true);

  // 不同 kind 不判重复：real2(1,2) vs complex(1,2,wRe=0,wIm=0)
  let u = makeUnit();
  u = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  const tMixed = applyUnitEvent(u, {
    type: 'addPoint',
    point: { id: 'p2', kind: POINT_KIND.COMPLEX, x: 1, y: 2, wRe: 0, wIm: 0 },
  });
  eqCheck('S-12 real2 vs complex 不判重复（duplicate 非 true）', 'real2+complex(1,2,0,0)', tMixed.duplicate, undefined);
  eqCheck('S-12 real2 vs complex points.length 增 = 2', 'real2+complex(1,2,0,0)', tMixed.unit.points.length, 2);
  eqCheck('S-12 real2 vs complex needsRefit = true', 'real2+complex(1,2,0,0)', tMixed.needsRefit, true);
}

// ============================================================
// 二、退化输入段（非法操作零副作用）
// ============================================================
console.log('\n二、退化输入段（非法操作零副作用）:');

// --- 入口与事件防御 ---
errCheck('unit = null → RangeError', 'applyUnitEvent(null, …)', '函数单元无效', () =>
  applyUnitEvent(null as unknown as Parameters<typeof applyUnitEvent>[0], { type: 'clearPoints' }),
);
errCheck('event = null → RangeError', 'applyUnitEvent(u, null)', '事件无效', () =>
  applyUnitEvent(makeUnit(), null as unknown as Parameters<typeof applyUnitEvent>[1]),
);
errCheck('未知 event type → RangeError', "type='nope'", '事件无效', () =>
  applyUnitEvent(makeUnit(), { type: 'nope' } as unknown as Parameters<typeof applyUnitEvent>[1]),
);

// --- addPoint 防御 ---
errCheck('addPoint point = null → RangeError', 'point=null', '点位数据无效', () =>
  applyUnitEvent(makeUnit(), { type: 'addPoint', point: null as unknown as RawPoint }),
);
errCheck('addPoint kind=real3 无 z → RangeError', 'real3 无 z', '点位数据无效', () =>
  applyUnitEvent(makeUnit(), { type: 'addPoint', point: { id: 'p1', kind: POINT_KIND.REAL3, x: 1, y: 2 } as RawPoint }),
);
errCheck('addPoint id = "" → RangeError', 'id=""', '点位数据无效', () =>
  applyUnitEvent(makeUnit(), { type: 'addPoint', point: real2('', 1, 2) }),
);

// --- updatePoint：不存在 id → RangeError 且零副作用 ---
{
  const u = applyUnitEvent(makeUnit(), { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  let threw = false;
  try {
    applyUnitEvent(u, { type: 'updatePoint', id: 'ghost', point: real2('x', 0, 0) });
  } catch (e) {
    threw = e instanceof RangeError && e.message.includes('点位更新无效');
  }
  report('updatePoint 不存在 id → RangeError 且 points 引用不变', threw && u.points.length === 1,
    `实得 threw=${String(threw)}, points.length=${u.points.length}（期望 RangeError 且长度 1 不变）`);
}

// --- removePoints：含缺失 id → RangeError 且零副作用；空数组 → RangeError ---
{
  const u = applyUnitEvent(makeUnit(), { type: 'addPoint', point: real2('p1', 1, 2) }).unit;
  let threw = false;
  try {
    applyUnitEvent(u, { type: 'removePoints', ids: ['p1', 'ghost'] });
  } catch (e) {
    threw = e instanceof RangeError && e.message.includes('ghost');
  }
  report('removePoints 含缺失 id → RangeError 且 points 引用/长度不变', threw && u.points.length === 1,
    `实得 threw=${String(threw)}, points.length=${u.points.length}（期望 RangeError 消息含 ghost 且长度 1 不变）`);
  errCheck('removePoints([]) → RangeError', 'ids=[]', '点位删除无效', () =>
    applyUnitEvent(u, { type: 'removePoints', ids: [] }),
  );
}

// --- submitExpression 防御 ---
errCheck('submitExpression("") → RangeError', "source=''", '表达式提交无效', () =>
  applyUnitEvent(makeUnit(), { type: 'submitExpression', source: '' }),
);
errCheck('submitExpression("  ") → RangeError', "source='  '", '表达式提交无效', () =>
  applyUnitEvent(makeUnit(), { type: 'submitExpression', source: '  ' }),
);
errCheck('submitExpression(42) → RangeError', 'source=42', '表达式提交无效', () =>
  applyUnitEvent(makeUnit(), { type: 'submitExpression', source: 42 as unknown as string }),
);

// --- applyFitOutcome 防御 ---
errCheck('applyFitOutcome unit = null → RangeError', 'unit=null', '函数单元无效', () =>
  applyFitOutcome(null as unknown as Parameters<typeof applyFitOutcome>[0], okOutcome),
);
errCheck('applyFitOutcome outcome = null → RangeError', 'outcome=null', '拟合结果无效', () =>
  applyFitOutcome(makeUnit(), null as unknown as FitOutcome),
);
errCheck('applyFitOutcome status 未知 → RangeError', "status='weird'", '拟合结果无效', () =>
  applyFitOutcome(makeUnit(), { status: 'weird' } as unknown as FitOutcome),
);

// ============================================================
// 三、端到端剧本段
// ============================================================
console.log('\n三、端到端剧本段:');

function dump(step: string, u: ReturnType<typeof createFunctionUnit>, extra = ''): void {
  console.log(
    `    [${step}] manual=${JSON.stringify(u.manualExpression)}, fitted=${JSON.stringify(u.fittedExpression)}, src=${u.expressionSource}, points=${u.points.length}, meta=${u.fitMeta === null ? 'null' : 'set'}${extra}`,
  );
}

{
  // 剧本 A：create → submit（仅手动）→ addPoint（共存+重拟合）→ fit ok（写回）→ clearExpression（回落 fitted）→ clearPoints（manual=null → 回落 fitted）
  let u = makeUnit();
  dump('1 create', u);
  eqCheck('剧本 1 初始 src = none', 'createFunctionUnit', u.expressionSource, 'none');

  u = applyUnitEvent(u, { type: 'submitExpression', source: 'y = x + 1' }).unit;
  dump('2 submitExpression', u);
  eqCheck('剧本 2 src = manual（仅手动）', 'submitExpression', u.expressionSource, 'manual');

  const t3 = applyUnitEvent(u, { type: 'addPoint', point: real2('p1', 1, 2) });
  u = t3.unit;
  dump('3 addPoint', u, `，needsRefit=${t3.needsRefit}`);
  eqCheck('剧本 3 共存 + needsRefit = true', 'addPoint', t3.needsRefit, true);

  u = applyFitOutcome(u, okOutcome);
  dump('4 applyFitOutcome(ok)', u);
  eqCheck('剧本 4 fitted 写回 = x*2+1', 'applyFitOutcome(ok)', u.fittedExpression, 'x*2+1');
  eqCheck('剧本 4 fitMeta === okMeta（同引用）', 'applyFitOutcome(ok)', u.fitMeta === okMeta, true);

  const t5 = applyUnitEvent(u, { type: 'clearExpression' });
  u = t5.unit;
  dump('5 clearExpression', u);
  eqCheck('剧本 5 manual = null + 回落 fitted', 'clearExpression', `${String(u.manualExpression)},${u.expressionSource}`, 'null,fitted');

  const t6 = applyUnitEvent(u, { type: 'clearPoints' });
  u = t6.unit;
  dump('6 clearPoints', u);
  eqCheck('剧本 6 clearPoints 后回落 fitted（fitted 仍在）', 'clearPoints', u.expressionSource, 'fitted');
  eqCheck('剧本 6 points.length = 0', 'clearPoints', u.points.length, 0);

  // 剧本 B（另建变体）：create → addPoint → fit ok → clearExpression → clearExpression 后手动与拟合皆清空做不到（fitted 保留），
  // 因此 none 回落变体走「只有手动、无 fitted、clearExpression」路径：
  let v = createFunctionUnit('f2', '#00FF00', '2026-01-01T00:00:00.000Z', 1);
  v = applyUnitEvent(v, { type: 'submitExpression', source: 'y = x*2' }).unit;
  v = applyUnitEvent(v, { type: 'clearExpression' }).unit;
  dump('B 变体 manual 清空且无 fitted', v);
  eqCheck('剧本 B 回落 none（manual=null 且 fitted=null）', 'manual-only+clearExpr', v.expressionSource, 'none');
}

// ============================================================
// 四、冻结断言
// ============================================================
console.log('\n四、冻结断言:');

{
  const u0 = makeUnit();
  const t = applyUnitEvent(u0, { type: 'addPoint', point: real2('p1', 1, 2) });
  eqCheck('冻结：事件返回 unit Object.isFrozen', 'applyUnitEvent 返回值', Object.isFrozen(t.unit), true);
  eqCheck('冻结：事件返回 points 数组 Object.isFrozen', 'applyUnitEvent 返回值', Object.isFrozen(t.unit.points), true);
  eqCheck('冻结：初始 createFunctionUnit Object.isFrozen', 'createFunctionUnit', Object.isFrozen(u0), true);
  eqCheck('冻结：初始 points 数组 Object.isFrozen', 'createFunctionUnit', Object.isFrozen(u0.points), true);
  const afterFit = applyFitOutcome(t.unit, okOutcome);
  eqCheck('冻结：fit 写回 unit Object.isFrozen', 'applyFitOutcome(ok)', Object.isFrozen(afterFit), true);
  eqCheck('冻结：fit 写回 points 数组 Object.isFrozen', 'applyFitOutcome(ok)', Object.isFrozen(afterFit.points), true);
  eqCheck('冻结：clearPoints 空 points 数组 Object.isFrozen', 'clearPoints', Object.isFrozen(applyUnitEvent(t.unit, { type: 'clearPoints' }).unit.points), true);
}

// ============================================================
// 末行汇总
// ============================================================
console.log('\n参数说明：');
console.log('本模块 debug 模式支持参数：无（用例内置）');

if (failCount === 0) {
  console.log('全部断言通过');
} else {
  console.log(`断言失败 ${failCount} 条:`);
  for (const f of failureList) {
    console.log(`  - ${f}`);
  }
}
