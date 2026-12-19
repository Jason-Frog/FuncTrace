// debug/debug-fit-rank.ts — T2.10 排序与主流程验收脚本
//（TEST.md §1.2/§1.3 debug 规范、§3 G-01…G-10、§4 B-01…B-14、API.md §5.1 示例 A/B/C、TASKS T2.10 随机排序自洽）
// 无参数，用例与期望值全部内置；数值断言的 ε 写死在用例里（= 1e-6 × 该用例的 ctx.scale，契约 C-11/C-18）。
// 抽样点一律用 meta.coefficients / 候选 coefficients 手算（契约 C-16），**不 import core/fit/evaluate**（T2.11 未开工）。
import { FIT_THRESHOLDS, FIT_TYPE_PRIORITY, POINT_KIND } from '../src/core/appMeta';
import { AppError } from '../src/core/errors';
import { fitPoints, preprocess, rankCandidates, scaleFor } from '../src/core/fit/index';
import type {
  CandidateRecord,
  Coefficient,
  FitOptions,
  FitOutcome,
  Preprocessed,
  RawPoint,
} from '../src/core/fit/types';

console.log('=== debug-fit-rank ===');

let failCount = 0;
let totalCount = 0;
const failureList: string[] = [];

function report(name: string, ok: boolean, detail: string): void {
  totalCount += 1;
  if (!ok) {
    failCount += 1;
    failureList.push(`${name} — ${detail}`);
  }
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name} ${detail}`);
}

/** 离散断言：=== */
function eqCheck(name: string, input: string, actual: unknown, expected: unknown): void {
  report(name, actual === expected, `输入 ${input} 实得 ${String(actual)}（期望 ${String(expected)}，===）`);
}

/** 数值断言（绝对容差，ε 写死在调用处） */
function numCheck(name: string, input: string, actual: number, expected: number, eps: number): void {
  const diff = Math.abs(actual - expected);
  report(name, diff <= eps, `输入 ${input} 实得 ${actual}（期望 ${expected}，|差| = ${diff.toExponential(3)}，ε = ${eps}）`);
}

function real2(id: string, x: number, y: number): RawPoint {
  return { id, kind: POINT_KIND.REAL2, x, y };
}

function real3(id: string, x: number, y: number, z: number): RawPoint {
  return { id, kind: POINT_KIND.REAL3, x, y, z };
}

function cplx(id: string, x: number, y: number, wRe: number, wIm: number): RawPoint {
  return { id, kind: POINT_KIND.COMPLEX, x, y, wRe, wIm };
}

const AUTO: FitOptions = { lockType: null, fourierTerms: null };

function coefOf(c: { coefficients: readonly Coefficient[] }, name: string): number {
  return c.coefficients.find((k) => k.name === name)?.value ?? Number.NaN;
}

function coefAt(c: { coefficients: readonly Coefficient[] }, i: number): number {
  return c.coefficients[i]?.value ?? Number.NaN;
}

function byKey(cands: readonly CandidateRecord[], key: string): CandidateRecord | undefined {
  return cands.find((c) => c.key === key);
}

function byType(cands: readonly CandidateRecord[], type: string): CandidateRecord | undefined {
  return cands.find((c) => c.type === type);
}

/** 打印完整候选表（供肉眼核对） */
function printTable(tag: string, cands: readonly CandidateRecord[]): void {
  console.log(`  候选表 ${tag}（共 ${cands.length} 条）:`);
  for (const c of cands) {
    console.log(
      `    ${c.key} | type=${c.type} | paramCount=${c.paramCount} | order=${String(c.order)} | terms=${String(c.terms)} | nrmse=${String(c.nrmse)} | confidence=${String(c.confidence)} | redundant=${String(c.redundant)} | applicable=${String(c.applicable)} | skipReason=${String(c.skipReason)}`,
    );
  }
}

// ---------- debug 内自备的排序键 / pickMin 复算（不复制被测逻辑，只为交叉验证） ----------
type KeyPart = number | string;

function rankKey(c: CandidateRecord): readonly KeyPart[] {
  return [
    FIT_TYPE_PRIORITY.indexOf(c.type),
    c.paramCount,
    c.order ?? -1,
    c.terms ?? -1,
    c.nrmse ?? Number.POSITIVE_INFINITY,
    c.key,
  ];
}

function cmpKey(a: readonly KeyPart[], b: readonly KeyPart[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    if (typeof x === 'number' && typeof y === 'number') {
      if (x < y) return -1;
      if (x > y) return 1;
      continue;
    }
    const xs = String(x);
    const ys = String(y);
    if (xs < ys) return -1;
    if (xs > ys) return 1;
  }
  return 0;
}

function pickMin<T>(list: readonly T[], keyFn: (item: T) => readonly KeyPart[]): T | undefined {
  let best: T | undefined;
  let bestKey: readonly KeyPart[] | undefined;
  let found = false;
  for (const item of list) {
    const k = keyFn(item);
    if (!found || (bestKey !== undefined && cmpKey(k, bestKey) < 0)) {
      best = item;
      bestKey = k;
      found = true;
    }
  }
  return best;
}

function solvedOf(cands: readonly CandidateRecord[]): readonly CandidateRecord[] {
  return cands.filter(
    (c) =>
      c.applicable &&
      c.nrmse !== null &&
      c.maxResidual !== null &&
      c.r2 !== null &&
      c.confidence !== null &&
      c.expression !== null,
  );
}

function poolOf(cands: readonly CandidateRecord[]): readonly CandidateRecord[] {
  return solvedOf(cands).filter(
    (c) => !c.redundant && (c.confidence === 'exact' || c.confidence === 'accepted'),
  );
}

function lowPoolOf(cands: readonly CandidateRecord[]): readonly CandidateRecord[] {
  return solvedOf(cands).filter((c) => !c.redundant && c.confidence === 'low');
}

// ---------- 用 coefficients 手算的求值器（契约 C-16；不 import core/fit/evaluate） ----------
/** 升幂系数多项式：Σ c[i]·t^i */
function evalPolyAsc(coefs: readonly Coefficient[], t: number): number {
  let s = 0;
  let pow = 1;
  for (const c of coefs) {
    s += c.value * pow;
    pow *= t;
  }
  return s;
}

/** 傅里叶：ŷ = a0 + Σ_{k=1..K} (c_k·cos(k·w·(x−a)) + s_k·sin(k·w·(x−a)))，w = 2π/(b−a) */
function evalFourier(cand: CandidateRecord, x: number): number {
  const a = cand.domain?.xMin ?? 0;
  const b = cand.domain?.xMax ?? 1;
  const w = (2 * Math.PI) / (b - a);
  let y = coefOf(cand, 'a0');
  const K = cand.terms ?? 0;
  for (let k = 1; k <= K; k++) {
    const t = k * w * (x - a);
    y += coefOf(cand, `c${k}`) * Math.cos(t) + coefOf(cand, `s${k}`) * Math.sin(t);
  }
  return y;
}

/** 隐函数：F = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y²（系数按下标 0..5） */
function implicitF(cand: CandidateRecord, x: number, y: number): number {
  const a0 = coefAt(cand, 0);
  const a1 = coefAt(cand, 1);
  const a2 = coefAt(cand, 2);
  const a3 = coefAt(cand, 3);
  const a4 = coefAt(cand, 4);
  const a5 = coefAt(cand, 5);
  return a0 + a1 * x + a2 * y + a3 * x * x + a4 * x * y + a5 * y * y;
}

function implicitGradNorm(cand: CandidateRecord, x: number, y: number): number {
  const a1 = coefAt(cand, 1);
  const a2 = coefAt(cand, 2);
  const a3 = coefAt(cand, 3);
  const a4 = coefAt(cand, 4);
  const a5 = coefAt(cand, 5);
  const fx = a1 + 2 * a3 * x + a4 * y;
  const fy = a2 + a4 * x + 2 * a5 * y;
  return Math.hypot(fx, fy);
}

/** 一阶几何距离 d = |F| / max(‖∇F‖, floor)，floor = 1e-9 × ctx.scale（implicit.ts 口径） */
function implicitDistance(cand: CandidateRecord, x: number, y: number): number {
  const floor = 1e-9 * cand.scale;
  return Math.abs(implicitF(cand, x, y)) / Math.max(implicitGradNorm(cand, x, y), floor);
}

/** 多元：z = a + b·x + c·y（阶 2 追加 d·x² + e·x·y + f·y²），按下标 0..5 */
function evalMultivariate(cand: CandidateRecord, x: number, y: number): number {
  const a = coefAt(cand, 0);
  const b = coefAt(cand, 1);
  const c = coefAt(cand, 2);
  let z = a + b * x + c * y;
  if (cand.order === 2) {
    z += coefAt(cand, 3) * x * x + coefAt(cand, 4) * x * y + coefAt(cand, 5) * y * y;
  }
  return z;
}

/** 复变：w = a + b·z（阶 2 追加 c·z²），a = aRe + i·aIm，b = bRe + i·bIm，z = x + i·y */
function evalComplex(cand: CandidateRecord, x: number, y: number): { re: number; im: number } {
  const aRe = coefOf(cand, 'aRe');
  const aIm = coefOf(cand, 'aIm');
  const bRe = coefOf(cand, 'bRe');
  const bIm = coefOf(cand, 'bIm');
  let re = aRe + bRe * x - bIm * y;
  let im = aIm + bIm * x + bRe * y;
  if (cand.order === 2) {
    const cRe = coefOf(cand, 'cRe');
    const cIm = coefOf(cand, 'cIm');
    const z2Re = x * x - y * y;
    const z2Im = 2 * x * y;
    re += cRe * z2Re - cIm * z2Im;
    im += cRe * z2Im + cIm * z2Re;
  }
  return { re, im };
}

function sampleCheck(tag: string, got: number, expected: number, eps: number, label: string): void {
  const diff = Math.abs(got - expected);
  report(`${tag} 抽样点 ${label}`, diff <= eps, `→ 实得 ${got}（期望 ${expected}，差值 ${diff.toExponential(3)}，ε = ${eps}）`);
}

/** 异常用例：同时校验 AppError 的 code 与消息子串 */
function expectAppError(name: string, input: string, fn: () => unknown, code: string, substr: string): void {
  try {
    fn();
    report(name, false, `输入 ${input} 实得 未抛错（期望 AppError[${code}] 且消息含「${substr}」）`);
  } catch (e) {
    const isApp = e instanceof AppError;
    const gotCode = isApp ? e.code : '<非 AppError>';
    const msg = e instanceof Error ? e.message : String(e);
    const ok = isApp && e.code === code && msg.includes(substr);
    report(name, ok, `输入 ${input} 实得 AppError[${gotCode}]：${msg}（期望 code=${code} 且消息含「${substr}」）`);
  }
}

const PI = Math.PI;

// ============================================================
// 一、API.md §5.1 端到端示例 A / B / C
// ============================================================
console.log('\n一、API.md §5.1 端到端示例 A / B / C:');
{
  // --- 示例 A ---
  const pts = [real2('p1', 0, 1), real2('p2', 1, 3), real2('p3', 2, 5)];
  const tag = '示例A (0,1),(1,3),(2,5) auto';
  const o = fitPoints(pts, AUTO);
  const EPS = 5e-6; // scale = scaleY = 5
  eqCheck('示例A status', tag, o.status, 'ok');
  if (o.status === 'ok') {
    const m = o.meta;
    eqCheck('示例A meta.type', tag, m.type, 'linear');
    eqCheck('示例A meta.order', tag, m.order, 1);
    eqCheck('示例A meta.terms', tag, m.terms, null);
    eqCheck('示例A meta.template', tag, m.template, null);
    numCheck('示例A 系数 a1', tag, coefOf(m, 'a1'), 2, EPS);
    numCheck('示例A 系数 a0', tag, coefOf(m, 'a0'), 1, EPS);
    numCheck('示例A meta.r2', tag, m.r2, 1, EPS);
    numCheck('示例A meta.nrmse', tag, m.nrmse, 0, EPS);
    numCheck('示例A meta.maxResidual', tag, m.maxResidual, 0, EPS);
    eqCheck('示例A meta.domain.xMin', tag, m.domain.xMin, null);
    eqCheck('示例A meta.domain.xMax', tag, m.domain.xMax, null);
    eqCheck('示例A meta.domain.yMin', tag, m.domain.yMin, null);
    eqCheck('示例A meta.domain.yMax', tag, m.domain.yMax, null);
    eqCheck('示例A meta.expression', tag, m.expression, 'y = 2*x + 1');
    eqCheck('示例A meta.notes（JSON）', tag, JSON.stringify(m.notes), '[]');
    eqCheck('示例A meta.confidence', tag, m.confidence, 'exact');
    eqCheck('示例A meta.pointCount', tag, m.pointCount, 3);
    eqCheck('示例A meta.scale', tag, m.scale, 5);
    numCheck('示例A meta.epsilon', tag, m.epsilon, 5e-6, EPS);
  }
  const types = new Set(o.candidates.map((c) => c.type));
  eqCheck(
    '示例A candidates 含十类记录',
    tag,
    FIT_TYPE_PRIORITY.every((t) => types.has(t)),
    true,
  );
  console.log(`  示例A candidates 条数 = ${o.candidates.length}`);
}
{
  // --- 示例 B：全部候选超阈值（所有 applicable 候选 confidence === null）---
  const pts = [
    real2('b1', 1, -93.4),
    real2('b2', 2, 32.8),
    real2('b3', 3, -63.6),
    real2('b4', 4, 54.2),
    real2('b5', 5, -5.7),
    real2('b6', 6, -94.8),
    real2('b7', 7, -33.2),
  ];
  const tag = '示例B 7 点乱序（全部候选 > 5%）';
  const o = fitPoints(pts, AUTO);
  eqCheck('示例B status', tag, o.status, 'failed');
  if (o.status === 'failed') {
    eqCheck('示例B reason', tag, o.reason, 'all-over-threshold');
    eqCheck('示例B best 非 null', tag, o.best !== null, true);
    const usable = o.candidates.filter((c) => c.applicable && c.nrmse !== null);
    let minNrmse = Number.POSITIVE_INFINITY;
    for (const c of usable) minNrmse = Math.min(minNrmse, c.nrmse ?? Number.POSITIVE_INFINITY);
    eqCheck('示例B best.nrmse === 全部 usable 候选最小 nrmse', tag, o.best?.nrmse, minNrmse);
    eqCheck('示例B best.key（确定性 tie-break）', tag, o.best?.key, pickMin(usable, (c) => [c.nrmse ?? Number.POSITIVE_INFINITY, c.key])?.key);
    const allOver = usable.every((c) => c.confidence === null);
    eqCheck('示例B 全部 applicable 候选 confidence === null（全部超阈值）', tag, allOver, true);
    console.log(`  示例B usable 候选数 = ${usable.length}，best = ${String(o.best?.key)}，best.nrmse = ${String(o.best?.nrmse)}`);
  }
}
{
  // --- 示例 C：lockType='inverse' + 非单调点集 ---
  const pts = [real2('c1', 0, 0), real2('c2', 1, 1), real2('c3', 2, -1), real2('c4', 3, 2)];
  const tag = "示例C lockType='inverse' 非单调 4 点";
  const o = fitPoints(pts, { lockType: 'inverse', fourierTerms: null });
  eqCheck('示例C status', tag, o.status, 'failed');
  if (o.status === 'failed') {
    eqCheck('示例C reason', tag, o.reason, 'lock-unsatisfiable');
    eqCheck('示例C best === null', tag, o.best, null);
  }
  eqCheck('示例C candidates 恰 1 条', tag, o.candidates.length, 1);
  eqCheck('示例C 候选 skipReason', tag, o.candidates[0]?.skipReason, 'not-monotonic');
}

// ============================================================
// 二、G-01 … G-10 聚合（用 fitPoints）
// ============================================================
console.log('\n二、G-01 … G-10 聚合:');
{
  // --- G-01 常数 ---
  const pts = [real2('g1a', 1, 2), real2('g1b', 2, 2), real2('g1c', 3, 2)];
  const tag = 'G-01 (1,2),(2,2),(3,2)';
  const EPS = 2e-6; // scale = scaleY = 2
  const o = fitPoints(pts, AUTO);
  const cand = byType(o.candidates, 'constant');
  if (cand) {
    eqCheck('G-01 type', tag, cand.type, 'constant');
    eqCheck('G-01 order', tag, cand.order, null);
    eqCheck('G-01 paramCount', tag, cand.paramCount, 1);
    eqCheck('G-01 confidence', tag, cand.confidence, 'exact');
    eqCheck('G-01 redundant', tag, cand.redundant, false);
    numCheck('G-01 nrmse', tag, cand.nrmse ?? Number.NaN, 0, EPS);
    numCheck('G-01 maxResidual', tag, cand.maxResidual ?? Number.NaN, 0, EPS);
    numCheck('G-01 系数 c', tag, coefOf(cand, 'c'), 2, EPS);
  } else {
    report('G-01 常数候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  if (o.status === 'ok') {
    eqCheck('G-01 meta.type', tag, o.meta.type, 'constant');
    eqCheck('G-01 meta.scale', tag, o.meta.scale, 2);
    numCheck('G-01 meta.epsilon', tag, o.meta.epsilon, 2e-6, EPS);
    if (cand) {
      for (const x of [0, -5, 100]) {
        sampleCheck('G-01', evalPolyAsc(cand.coefficients, x), 2, EPS, `x=${x}`);
      }
    }
  } else {
    report('G-01 status', false, `输入 ${tag} 实得 ${o.status}（期望 ok）`);
  }
}
{
  // --- G-02 一次 ---
  const pts = [real2('g2a', 0, 1), real2('g2b', 1, 3), real2('g2c', 2, 5)];
  const tag = 'G-02 (0,1),(1,3),(2,5)';
  const EPS = 5e-6; // scale = scaleY = 5
  const o = fitPoints(pts, AUTO);
  const cand = byKey(o.candidates, 'linear:1');
  const konst = byKey(o.candidates, 'constant');
  if (cand) {
    eqCheck('G-02 type', tag, cand.type, 'linear');
    eqCheck('G-02 order', tag, cand.order, 1);
    eqCheck('G-02 paramCount', tag, cand.paramCount, 2);
    eqCheck('G-02 confidence', tag, cand.confidence, 'exact');
    numCheck('G-02 a1', tag, coefOf(cand, 'a1'), 2, EPS);
    numCheck('G-02 a0', tag, coefOf(cand, 'a0'), 1, EPS);
    numCheck('G-02 nrmse', tag, cand.nrmse ?? Number.NaN, 0, EPS);
    numCheck('G-02 r2', tag, cand.r2 ?? Number.NaN, 1, EPS);
    sampleCheck('G-02', evalPolyAsc(cand.coefficients, -1), -1, EPS, 'x=-1');
    sampleCheck('G-02', evalPolyAsc(cand.coefficients, 0.5), 2, EPS, 'x=0.5');
    sampleCheck('G-02', evalPolyAsc(cand.coefficients, 10), 21, EPS, 'x=10');
  } else {
    report('G-02 一次候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  if (konst) {
    numCheck(
      'G-02 常数候选 nrmse（TEST.md G-02 写 0.4 系笔误，实算 ≈0.3266）',
      tag,
      konst.nrmse ?? Number.NaN,
      0.3266,
      EPS,
    );
    eqCheck('G-02 常数候选 skipReason', tag, konst.skipReason, 'residual-over-threshold');
    eqCheck('G-02 常数候选 confidence', tag, konst.confidence, null);
  }
}
{
  // --- G-03 二次 ---
  const pts = [real2('g3a', -1, 1), real2('g3b', 0, 0), real2('g3c', 1, 1), real2('g3d', 2, 4)];
  const tag = 'G-03 (-1,1),(0,0),(1,1),(2,4)';
  const EPS = 4e-6; // scale = scaleY = 4
  const o = fitPoints(pts, AUTO);
  const cand = byKey(o.candidates, 'quadratic:2');
  const lin = byKey(o.candidates, 'linear:1');
  const konst = byKey(o.candidates, 'constant');
  if (cand) {
    eqCheck('G-03 type', tag, cand.type, 'quadratic');
    eqCheck('G-03 order', tag, cand.order, 2);
    eqCheck('G-03 paramCount', tag, cand.paramCount, 3);
    eqCheck('G-03 confidence', tag, cand.confidence, 'exact');
    numCheck('G-03 a2', tag, coefOf(cand, 'a2'), 1, EPS);
    numCheck('G-03 a1', tag, coefOf(cand, 'a1'), 0, EPS);
    numCheck('G-03 a0', tag, coefOf(cand, 'a0'), 0, EPS);
    sampleCheck('G-03', evalPolyAsc(cand.coefficients, -2), 4, EPS, 'x=-2');
    sampleCheck('G-03', evalPolyAsc(cand.coefficients, 0.5), 0.25, EPS, 'x=0.5');
    sampleCheck('G-03', evalPolyAsc(cand.coefficients, 3), 9, EPS, 'x=3');
  } else {
    report('G-03 二次候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  if (lin) {
    numCheck('G-03 一次候选 nrmse（淘汰）', tag, lin.nrmse ?? Number.NaN, 0.25, EPS);
    eqCheck('G-03 一次候选 confidence', tag, lin.confidence, null);
  }
  if (konst) {
    numCheck('G-03 常数候选 nrmse（淘汰）', tag, konst.nrmse ?? Number.NaN, 0.375, EPS);
    eqCheck('G-03 常数候选 confidence', tag, konst.confidence, null);
  }
}
{
  // --- G-04 三次 ---
  const pts = [real2('g4a', -2, -6), real2('g4b', -1, 0), real2('g4c', 0, 0), real2('g4d', 1, 0), real2('g4e', 2, 6)];
  const tag = 'G-04 y = x^3 - x 5 点';
  const EPS = 6e-6; // scale = scaleY = 6
  const o = fitPoints(pts, AUTO);
  const cand = byKey(o.candidates, 'cubic:3');
  const quad = byKey(o.candidates, 'quadratic:2');
  const lin = byKey(o.candidates, 'linear:1');
  const konst = byKey(o.candidates, 'constant');
  if (cand) {
    eqCheck('G-04 type', tag, cand.type, 'cubic');
    eqCheck('G-04 order', tag, cand.order, 3);
    eqCheck('G-04 paramCount', tag, cand.paramCount, 4);
    eqCheck('G-04 confidence', tag, cand.confidence, 'exact');
    eqCheck('G-04 redundant（多项式豁免 C-1）', tag, cand.redundant, false);
    numCheck('G-04 a3', tag, coefOf(cand, 'a3'), 1, EPS);
    numCheck('G-04 a2', tag, coefOf(cand, 'a2'), 0, EPS);
    numCheck('G-04 a1', tag, coefOf(cand, 'a1'), -1, EPS);
    numCheck('G-04 a0', tag, coefOf(cand, 'a0'), 0, EPS);
    sampleCheck('G-04', evalPolyAsc(cand.coefficients, -0.5), 0.375, EPS, 'x=-0.5');
    sampleCheck('G-04', evalPolyAsc(cand.coefficients, 1.5), 1.875, EPS, 'x=1.5');
    sampleCheck('G-04', evalPolyAsc(cand.coefficients, 3), 24, EPS, 'x=3');
  } else {
    report('G-04 三次候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  // TEST.md G-04 附带断言写「≈0.2829 / ≈0.6325」是四位有效数字近似，与实算差 4e-5 ~ 6e-5 > ε；
  // 按磁盘实算精确值断言（ε = 1e-6 × scale = 6e-6），并留档 TEST.md 的近似写法。
  if (quad) {
    numCheck('G-04 二次候选 nrmse（淘汰；TEST.md 写 ≈0.2829）', tag, quad.nrmse ?? Number.NaN, 0.282842712474619, EPS);
    eqCheck('G-04 二次候选 confidence', tag, quad.confidence, null);
  }
  if (lin) {
    numCheck('G-04 一次候选 nrmse（淘汰；TEST.md 写 ≈0.2829）', tag, lin.nrmse ?? Number.NaN, 0.282842712474619, EPS);
    eqCheck('G-04 一次候选 confidence', tag, lin.confidence, null);
  }
  if (konst) {
    numCheck('G-04 常数候选 nrmse（淘汰；TEST.md 写 ≈0.6325）', tag, konst.nrmse ?? Number.NaN, 0.6324555320336759, EPS);
    eqCheck('G-04 常数候选 confidence', tag, konst.confidence, null);
  }
}
{
  // --- G-05 初等复合 ---
  const pts: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    const x = (k * PI) / 6;
    pts.push(real2(`g5-${k}`, x, Math.sin(x)));
  }
  const tag = 'G-05 x_k = k·π/6（13 点），y = sin(x)';
  const o = fitPoints(pts, AUTO);
  printTable(tag, o.candidates);
  eqCheck('G-05 status', tag, o.status, 'ok');
  if (o.status === 'ok') {
    eqCheck('G-05 meta.type', tag, o.meta.type, 'elementary');
    eqCheck('G-05 meta.confidence', tag, o.meta.confidence, 'exact');
    const picked = pickMin(poolOf(o.candidates), rankKey);
    eqCheck('G-05 采用者 template === pickMin(pool,key).template（不写死 cos）', tag, o.meta.template, picked?.template ?? null);
    const adopted = byKey(o.candidates, `elementary:${String(o.meta.template)}`);
    eqCheck('G-05 采用者 paramCount', tag, adopted?.paramCount, 3);
    eqCheck('G-05 采用者 redundant', tag, adopted?.redundant, false);
  }
  const cubic = byKey(o.candidates, 'cubic:3');
  if (cubic) {
    eqCheck('G-05 三次候选 nrmse > 0.05（淘汰）', tag, (cubic.nrmse ?? 0) > 0.05, true);
    eqCheck('G-05 三次候选 confidence', tag, cubic.confidence, null);
  }
  const inv = byType(o.candidates, 'inverse');
  eqCheck('G-05 反函数 skipReason', tag, inv?.skipReason, 'not-monotonic');
  const f1 = byKey(o.candidates, 'fourier:1');
  if (f1) {
    eqCheck('G-05 傅里叶 K=1 confidence（精确）', tag, f1.confidence, 'exact');
    eqCheck(
      'G-05 傅里叶优先级低于初等复合（priority index 更大）',
      tag,
      FIT_TYPE_PRIORITY.indexOf('fourier') > FIT_TYPE_PRIORITY.indexOf('elementary'),
      true,
    );
  }
}
{
  // --- G-06 傅里叶 ---
  const pts: RawPoint[] = [];
  for (let k = 0; k <= 12; k++) {
    const x = (k * PI) / 6;
    pts.push(real2(`g6-${k}`, x, Math.sin(x) + 0.5 * Math.sin(3 * x)));
  }
  const tag = 'G-06 y = sin(x) + 0.5·sin(3x)（13 点）';
  const EPS = 1e-6; // scale = scaleY = max(1, max|y|) ≈ 1.0000000000000004（TEST.md 写 1.5 系笔误）
  const o = fitPoints(pts, AUTO);
  eqCheck('G-06 status', tag, o.status, 'ok');
  if (o.status === 'ok') {
    const m = o.meta;
    eqCheck('G-06 meta.type', tag, m.type, 'fourier');
    eqCheck('G-06 meta.terms', tag, m.terms, 3);
    eqCheck('G-06 meta.confidence', tag, m.confidence, 'exact');
    console.log(`  G-06 meta.scale = ${m.scale}（TEST.md §3 G-06 写 scale = 1.5，磁盘按 scaleY = max(1, max|y|) 实算；网格上 max|y| = 1）`);
    eqCheck('G-06 meta.domain.xMin', tag, m.domain.xMin, 0);
    numCheck('G-06 meta.domain.xMax（2π）', tag, m.domain.xMax ?? Number.NaN, 2 * PI, EPS);
    // notes 原文模板为「局部拟合，仅在 x ∈ [a, b] 内有效」，磁盘把 a、b 写成本次拟合的数值
    eqCheck(
      'G-06 notes 含「局部拟合，仅在 x ∈ [a, b] 内有效」（a、b 已数值化）',
      tag,
      m.notes.some((s) => s.startsWith('局部拟合，仅在 x ∈ [') && s.endsWith('] 内有效')),
      true,
    );
    const adopted = byKey(o.candidates, 'fourier:3');
    eqCheck('G-06 采用者 paramCount', tag, adopted?.paramCount, 7);
    if (adopted) {
      sampleCheck('G-06', evalFourier(adopted, PI / 12), 0.6123724356957945, EPS, 'x=π/12');
      sampleCheck('G-06', evalFourier(adopted, PI / 4), 1.0606601717798214, EPS, 'x=π/4');
      sampleCheck('G-06', evalFourier(adopted, (5 * PI) / 12), 0.6123724356957945, EPS, 'x=5π/12');
    }
  }
  for (const key of ['fourier:1', 'fourier:2']) {
    const c = byKey(o.candidates, key);
    if (c) {
      eqCheck(`G-06 ${key} nrmse > 0.05（淘汰）`, tag, (c.nrmse ?? 0) > 0.05, true);
      eqCheck(`G-06 ${key} confidence`, tag, c.confidence, null);
    }
  }
}
{
  // --- G-07 反函数（锁定类型）---
  const pts = [real2('g7a', 0, 0), real2('g7b', 2, 1), real2('g7c', 6, 2), real2('g7d', 12, 3), real2('g7e', 20, 4)];
  const tag = "G-07 lockType='inverse' x = y^2 + y";
  const EPS = 2e-5; // scale = scaleX = 20
  const o = fitPoints(pts, { lockType: 'inverse', fourierTerms: null });
  eqCheck('G-07 status', tag, o.status, 'ok');
  const cand = byType(o.candidates, 'inverse');
  if (cand) {
    eqCheck('G-07 type', tag, cand.type, 'inverse');
    eqCheck('G-07 order', tag, cand.order, 2);
    eqCheck('G-07 paramCount', tag, cand.paramCount, 3);
    eqCheck('G-07 confidence', tag, cand.confidence, 'exact');
    eqCheck('G-07 domain.yMin', tag, cand.domain?.yMin, 0);
    eqCheck('G-07 domain.yMax', tag, cand.domain?.yMax, 4);
    eqCheck('G-07 候选 scale === 20（scaleX，不是 scaleY = 4）', tag, cand.scale, 20);
    numCheck('G-07 候选 epsilon === 2e-5', tag, cand.epsilon, 2e-5, EPS);
    sampleCheck('G-07', evalPolyAsc(cand.coefficients, 0.5), 0.75, EPS, 'y=0.5');
    sampleCheck('G-07', evalPolyAsc(cand.coefficients, 2.5), 8.75, EPS, 'y=2.5');
    sampleCheck('G-07', evalPolyAsc(cand.coefficients, 3.5), 15.75, EPS, 'y=3.5');
  } else {
    report('G-07 反函数候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
}
{
  // --- G-08 隐函数（单位圆 8 点）---
  const h = 0.7071067811865476;
  const pts = [
    real2('g8a', 1, 0),
    real2('g8b', h, h),
    real2('g8c', 0, 1),
    real2('g8d', -h, h),
    real2('g8e', -1, 0),
    real2('g8f', -h, -h),
    real2('g8g', 0, -1),
    real2('g8h', h, -h),
  ];
  const tag = 'G-08 单位圆 8 点';
  const EPS = 1e-6; // scale = max(scaleX, scaleY) = 1
  const o = fitPoints(pts, AUTO);
  eqCheck('G-08 status', tag, o.status, 'ok');
  const cand = byType(o.candidates, 'implicit');
  if (cand) {
    eqCheck('G-08 type', tag, cand.type, 'implicit');
    eqCheck('G-08 order', tag, cand.order, 2);
    eqCheck('G-08 paramCount', tag, cand.paramCount, 5);
    eqCheck('G-08 confidence', tag, cand.confidence, 'exact');
    eqCheck('G-08 redundant', tag, cand.redundant, false);
    eqCheck('G-08 scale', tag, cand.scale, 1);
    numCheck('G-08 epsilon', tag, cand.epsilon, 1e-6, EPS);
    // 系数与 a_true = (-1, 0, 0, 1, 0, 1) 的 |cos| > 0.999
    const aTrue = [-1, 0, 0, 1, 0, 1];
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < 6; i++) {
      const av = coefAt(cand, i);
      const bv = aTrue[i] ?? 0;
      dot += av * bv;
      na += av * av;
      nb += bv * bv;
    }
    const cos = Math.abs(dot / Math.sqrt(na * nb));
    report('G-08 系数与 a_true 余弦相似度 |cos| > 0.999', cos > 0.999, `输入 ${tag} 实得 ${cos}（期望 > 0.999）`);
    const d1 = implicitDistance(cand, 0.6, 0.8);
    const d2 = implicitDistance(cand, 0.6, -0.8);
    report('G-08 抽样点 (0.6, 0.8) |F|/‖∇F‖ ≤ 1e-6', d1 <= 1e-6, `输入 ${tag} 实得 ${d1}（期望 ≤ 1e-6）`);
    report('G-08 抽样点 (0.6, -0.8) |F|/‖∇F‖ ≤ 1e-6', d2 <= 1e-6, `输入 ${tag} 实得 ${d2}（期望 ≤ 1e-6）`);
    // (0,0)：∇F = 0 → 走 floor = 1e-9 × scale，d ≈ 5.77e8；TEST.md G-08 写「≈0.5」系笔误（意图是「远离曲线」）
    const d0 = implicitDistance(cand, 0, 0);
    report(
      'G-08 抽样点 (0,0) |F|/‖∇F‖（磁盘口径：∇F = 0 → floor；TEST.md 意图值 0.5 系笔误）',
      d0 > 1e6,
      `输入 ${tag} 实得 ${d0}（期望 > 1e6；TEST.md 写 ≈0.5 留档）`,
    );
  } else {
    report('G-08 隐函数候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  const inv = byType(o.candidates, 'inverse');
  eqCheck('G-08 反函数 skipReason', tag, inv?.skipReason, 'not-monotonic');
  for (const key of ['linear:1', 'quadratic:2', 'cubic:3']) {
    const c = byKey(o.candidates, key);
    if (c) eqCheck(`G-08 ${key} nrmse > 0.05（淘汰）`, tag, (c.nrmse ?? 0) > 0.05, true);
  }
}
{
  // --- G-09 多元（real3）---
  const pts = [
    real3('g9a', 0, 0, 1),
    real3('g9b', 1, 0, 3),
    real3('g9c', 0, 1, 4),
    real3('g9d', 1, 1, 6),
    real3('g9e', 2, 0, 5),
    real3('g9f', 0, 2, 7),
    real3('g9g', 2, 1, 8),
    real3('g9h', 1, 2, 9),
  ];
  const tag = 'G-09 real3 8 点 z = 1 + 2x + 3y';
  const EPS = 9e-6; // scale = scaleZ = 9
  const o = fitPoints(pts, AUTO);
  eqCheck('G-09 status', tag, o.status, 'ok');
  const cand = byKey(o.candidates, 'multivariate:1');
  const cand2 = byKey(o.candidates, 'multivariate:2');
  if (cand) {
    eqCheck('G-09 type', tag, cand.type, 'multivariate');
    eqCheck('G-09 order', tag, cand.order, 1);
    eqCheck('G-09 paramCount', tag, cand.paramCount, 3);
    eqCheck('G-09 confidence', tag, cand.confidence, 'exact');
    sampleCheck('G-09', evalMultivariate(cand, 3, 1), 10, EPS, '(x=3, y=1)');
    sampleCheck('G-09', evalMultivariate(cand, 0.5, 0.5), 3.5, EPS, '(x=0.5, y=0.5)');
  } else {
    report('G-09 多元阶 1 候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  if (o.status === 'ok') {
    eqCheck('G-09 meta.scale', tag, o.meta.scale, 9);
    numCheck('G-09 meta.epsilon', tag, o.meta.epsilon, 9e-6, EPS);
    eqCheck(
      'G-09 notes 含「投影维度：y = 1 截面」',
      tag,
      o.meta.notes.some((s) => s.includes('投影维度：y = 1 截面')),
      true,
    );
  }
  if (cand2) {
    eqCheck('G-09 阶 2 候选 paramCount', tag, cand2.paramCount, 6);
    eqCheck('G-09 阶 2 候选 redundant', tag, cand2.redundant, false);
  }
  // 契约 C-15：二维类型仅对 real2 求解；real3 点集 → 全部二维候选 applicable=false + skipReason='no-third-dimension'
  const twoD = o.candidates.filter((c) => c.type !== 'multivariate' && c.type !== 'complex');
  for (const c of twoD) {
    eqCheck(`G-09 ${c.key} applicable`, tag, c.applicable, false);
    eqCheck(`G-09 ${c.key} skipReason`, tag, c.skipReason, 'no-third-dimension');
  }
  console.log(
    `  G-09 二维候选 skipReason（契约 C-15 kind 门槛）: ${twoD
      .map((c) => `${c.key}=${String(c.skipReason)}`)
      .join(' | ')}`,
  );
}
{
  // --- G-10 复变（complex）---
  const pts = [
    cplx('g10a', 1, 0, 1, 0),
    cplx('g10b', 0, 1, 0, 1),
    cplx('g10c', 1, 1, 1, 1),
    cplx('g10d', 2, 0, 2, 0),
    cplx('g10e', 0, 2, 0, 2),
  ];
  const tag = 'G-10 complex 5 点 w = z';
  const EPS = 2e-6; // scale = scaleW = 2
  const o = fitPoints(pts, AUTO);
  eqCheck('G-10 status', tag, o.status, 'ok');
  const cand = byKey(o.candidates, 'complex:1');
  const cand2 = byKey(o.candidates, 'complex:2');
  if (cand) {
    eqCheck('G-10 type', tag, cand.type, 'complex');
    eqCheck('G-10 order', tag, cand.order, 1);
    eqCheck('G-10 paramCount', tag, cand.paramCount, 4);
    eqCheck('G-10 confidence', tag, cand.confidence, 'exact');
    numCheck('G-10 aRe', tag, coefOf(cand, 'aRe'), 0, EPS);
    numCheck('G-10 aIm', tag, coefOf(cand, 'aIm'), 0, EPS);
    numCheck('G-10 bRe', tag, coefOf(cand, 'bRe'), 1, EPS);
    numCheck('G-10 bIm', tag, coefOf(cand, 'bIm'), 0, EPS);
    const w1 = evalComplex(cand, 3, 1);
    sampleCheck('G-10', w1.re, 3, EPS, 'z=3+1i → Re(w)');
    sampleCheck('G-10', w1.im, 1, EPS, 'z=3+1i → Im(w)');
    const w2 = evalComplex(cand, -1, 2);
    sampleCheck('G-10', w2.re, -1, EPS, 'z=-1+2i → Re(w)');
    sampleCheck('G-10', w2.im, 2, EPS, 'z=-1+2i → Im(w)');
  } else {
    report('G-10 复变阶 1 候选存在', false, `输入 ${tag} 实得 缺失（期望存在）`);
  }
  if (o.status === 'ok') {
    eqCheck('G-10 meta.scale', tag, o.meta.scale, 2);
    numCheck('G-10 meta.epsilon', tag, o.meta.epsilon, 2e-6, EPS);
  }
  if (cand2) {
    eqCheck('G-10 阶 2 候选 paramCount', tag, cand2.paramCount, 6);
    eqCheck('G-10 阶 2 候选 redundant（n=5 < 7）', tag, cand2.redundant, true);
  }
  // 契约 C-15：二维类型仅对 real2 求解；complex 点集 → 全部二维候选 applicable=false + skipReason='not-complex'
  const twoD = o.candidates.filter((c) => c.type !== 'complex' && c.type !== 'multivariate');
  for (const c of twoD) {
    eqCheck(`G-10 ${c.key} applicable`, tag, c.applicable, false);
    eqCheck(`G-10 ${c.key} skipReason`, tag, c.skipReason, 'not-complex');
  }
  console.log(
    `  G-10 二维候选 skipReason（契约 C-15 kind 门槛）: ${twoD
      .map((c) => `${c.key}=${String(c.skipReason)}`)
      .join(' | ')}`,
  );
}

// ============================================================
// 三、边界与退化（B-01 … B-14）
// ============================================================
console.log('\n三、边界与退化（B-01 … B-14）:');
{
  // --- B-01 单点 ---
  const tag = 'B-01 单点 (3,7)';
  const o = fitPoints([real2('b01', 3, 7)], AUTO);
  eqCheck('B-01 status', tag, o.status, 'ok');
  if (o.status === 'ok') {
    eqCheck('B-01 meta.type', tag, o.meta.type, 'constant');
    eqCheck('B-01 meta.confidence', tag, o.meta.confidence, 'exact');
    numCheck('B-01 系数 c', tag, coefOf(o.meta, 'c'), 7, 7e-6);
  }
  for (const key of ['linear:1', 'quadratic:2', 'cubic:3']) {
    const c = byKey(o.candidates, key);
    eqCheck(`B-01 ${key} applicable`, tag, c?.applicable, false);
    eqCheck(`B-01 ${key} skipReason`, tag, c?.skipReason, 'points-insufficient');
  }
  for (const t of ['elementary', 'inverse', 'implicit', 'fourier']) {
    const c = byType(o.candidates, t);
    eqCheck(`B-01 ${t} applicable`, tag, c?.applicable, false);
    eqCheck(`B-01 ${t} skipReason`, tag, c?.skipReason, 'points-insufficient');
  }
  // 磁盘按契约 C-15「kind 门槛优先」实现，与 TEST.md B-01 写的 points-insufficient 冲突 → 断言磁盘口径并留档
  eqCheck('B-01 多元 skipReason（C-15 kind 门槛优先）', tag, byType(o.candidates, 'multivariate')?.skipReason, 'no-third-dimension');
  eqCheck('B-01 复变 skipReason（C-15 kind 门槛优先）', tag, byType(o.candidates, 'complex')?.skipReason, 'not-complex');
  console.log('  B-01 留档：TEST.md 写多元/复变 skipReason=points-insufficient，磁盘按 C-15「kind 门槛优先于点数判定」返回 no-third-dimension / not-complex');
}
{
  // --- B-02 两点 x 相同 ---
  const tag = 'B-02 (1,2),(1,3)';
  const o = fitPoints([real2('b02a', 1, 2), real2('b02b', 1, 3)], AUTO);
  eqCheck('B-02 status', tag, o.status, 'failed');
  if (o.status === 'failed') {
    eqCheck('B-02 reason', tag, o.reason, 'all-over-threshold');
    eqCheck('B-02 best.type', tag, o.best?.type, 'constant');
    numCheck('B-02 best.nrmse', tag, o.best?.nrmse ?? Number.NaN, 0.166667, 3e-6);
  }
  eqCheck('B-02 一次 skipReason', tag, byKey(o.candidates, 'linear:1')?.skipReason, 'x-range-zero');
}
{
  // --- B-02b 三点 y 全相同 ---
  const tag = 'B-02b (1,2),(2,2),(3,2)';
  const o = fitPoints([real2('b02c', 1, 2), real2('b02d', 2, 2), real2('b02e', 3, 2)], AUTO);
  eqCheck('B-02b 反函数 skipReason', tag, byType(o.candidates, 'inverse')?.skipReason, 'y-range-zero');
  eqCheck('B-02b 一次 applicable', tag, byKey(o.candidates, 'linear:1')?.applicable, true);
  eqCheck('B-02b 二次 applicable', tag, byKey(o.candidates, 'quadratic:2')?.applicable, true);
  // 三次最低点数 4（需求 7.2），n = 3 → points-insufficient；TEST.md B-02b 写「三次 applicable === true」系笔误
  eqCheck('B-02b 三次 applicable（n=3 < 4，磁盘口径）', tag, byKey(o.candidates, 'cubic:3')?.applicable, false);
  eqCheck('B-02b 三次 skipReason', tag, byKey(o.candidates, 'cubic:3')?.skipReason, 'points-insufficient');
  console.log('  B-02b 留档：TEST.md 写「一次/二次/三次 applicable === true」，但三次最低点数为 4（需求 7.2），n=3 时磁盘返回 points-insufficient');
  if (o.status === 'ok') {
    eqCheck('B-02b 自动采用者 type', tag, o.meta.type, 'constant');
  } else {
    report('B-02b status', false, `输入 ${tag} 实得 ${o.status}（期望 ok）`);
  }
}
{
  // --- B-04 空数组 ---
  const tag = 'B-04 空数组 []';
  const o = fitPoints([], AUTO);
  eqCheck('B-04 status', tag, o.status, 'failed');
  if (o.status === 'failed') eqCheck('B-04 reason', tag, o.reason, 'empty-points');
  eqCheck('B-04 candidates.length === 10', tag, o.candidates.length, 10);
  for (const t of FIT_TYPE_PRIORITY) {
    eqCheck(`B-04 ${t} 恰 1 条`, tag, o.candidates.filter((c) => c.type === t).length, 1);
  }
  eqCheck('B-04 全部 applicable === false', tag, o.candidates.every((c) => c.applicable === false), true);
}
{
  // --- B-07a 插值陷阱 ---
  const pts = [real2('e1', 0, 1), real2('e2', 1, 7.389056099), real2('e3', 2, 54.59815003), real2('e4', 3, 403.4287935)];
  const tag = 'B-07a y = e^{2x} 4 点';
  const EPS = 403.4287935e-6;
  const o = fitPoints(pts, AUTO);
  printTable(tag, o.candidates);
  const quad = byKey(o.candidates, 'quadratic:2');
  const cubic = byKey(o.candidates, 'cubic:3');
  if (quad) {
    numCheck('B-07a 二次候选 nrmse ≈ 0.0723（> 5% → 淘汰）', tag, quad.nrmse ?? Number.NaN, 0.0723, EPS);
    eqCheck('B-07a 二次候选 confidence === null', tag, quad.confidence, null);
  }
  if (cubic) {
    eqCheck('B-07a 三次候选 paramCount', tag, cubic.paramCount, 4);
    eqCheck('B-07a 三次候选 redundant（多项式豁免）', tag, cubic.redundant, false);
    eqCheck('B-07a 三次候选 confidence', tag, cubic.confidence, 'exact');
  }
  if (o.status === 'ok') {
    const picked = pickMin(poolOf(o.candidates), rankKey);
    eqCheck('B-07a 采用者 type === pickMin(pool,key).type（不写死类型）', tag, o.meta.type, picked?.type ?? null);
  } else {
    report('B-07a status', false, `输入 ${tag} 实得 ${o.status}（期望 ok）`);
  }
  const types = new Set(o.candidates.map((c) => c.type));
  eqCheck('B-07a candidates 保留十类全部记录', tag, FIT_TYPE_PRIORITY.every((t) => types.has(t)), true);
}
{
  // --- B-07b 同点集自动模式 ---
  const pts = [real2('e1', 0, 1), real2('e2', 1, 7.389056099), real2('e3', 2, 54.59815003), real2('e4', 3, 403.4287935)];
  const tag = 'B-07b 同 B-07a 点集，自动模式';
  const o = fitPoints(pts, AUTO);
  console.log(`  B-07b 全部候选 type / paramCount / nrmse / confidence / redundant:`);
  for (const c of o.candidates) {
    console.log(
      `    ${c.key} | ${c.type} | ${c.paramCount} | ${String(c.nrmse)} | ${String(c.confidence)} | ${String(c.redundant)}`,
    );
  }
  if (o.status === 'ok' || o.status === 'low') {
    const adopted = o.candidates.find(
      (c) => c.type === o.meta.type && c.template === o.meta.template && c.order === o.meta.order && c.terms === o.meta.terms,
    );
    eqCheck('B-07b 自动采用者 redundant === false', tag, adopted?.redundant, false);
    eqCheck(
      "B-07b meta.confidence ∈ {'exact','accepted'}",
      tag,
      o.meta.confidence === 'exact' || o.meta.confidence === 'accepted',
      true,
    );
  } else {
    report('B-07b status', false, `输入 ${tag} 实得 ${o.status}（期望 ok / low）`);
  }
}
{
  // --- B-07c 动态调整 minRedundancy ---
  const pts = [real2('c1', 0, 0), real2('c2', 2, 1), real2('c3', 6, 2)];
  const tag = 'B-07c 反函数 3 点 (0,0),(2,1),(6,2)';
  const oDef = fitPoints(pts, AUTO);
  const oMin0 = fitPoints(pts, { lockType: null, fourierTerms: null, minRedundancy: 0 });
  const invDef = byType(oDef.candidates, 'inverse');
  const invMin0 = byType(oMin0.candidates, 'inverse');
  eqCheck('B-07c 反函数候选 paramCount', tag, invDef?.paramCount, 3);
  eqCheck('B-07c 默认 minRedundancy 下 redundant', tag, invDef?.redundant, true);
  eqCheck('B-07c minRedundancy=0 下 redundant', tag, invMin0?.redundant, false);
  const coefsSame =
    invDef !== undefined &&
    invMin0 !== undefined &&
    invDef.coefficients.length === invMin0.coefficients.length &&
    invDef.coefficients.every((k, i) => k.name === invMin0.coefficients[i]?.name && k.value === invMin0.coefficients[i]?.value);
  eqCheck('B-07c 两种参数下 coefficients 逐项 === 不变', tag, coefsSame, true);
  eqCheck('B-07c 两种参数下 nrmse === 不变', tag, invDef?.nrmse, invMin0?.nrmse);
  const domSame =
    invDef !== undefined &&
    invMin0 !== undefined &&
    invDef.domain?.xMin === invMin0.domain?.xMin &&
    invDef.domain?.xMax === invMin0.domain?.xMax &&
    invDef.domain?.yMin === invMin0.domain?.yMin &&
    invDef.domain?.yMax === invMin0.domain?.yMax;
  eqCheck('B-07c 两种参数下 domain 逐项 === 不变', tag, domSame, true);
}
{
  // --- B-07e 多项式豁免 ---
  const groups: { label: string; pts: RawPoint[]; key: string; type: string }[] = [
    { label: '2 点 (0,1),(1,3)', pts: [real2('x1', 0, 1), real2('x2', 1, 3)], key: 'linear:1', type: 'linear' },
    { label: '3 点 (0,0),(1,1),(2,4)', pts: [real2('y1', 0, 0), real2('y2', 1, 1), real2('y3', 2, 4)], key: 'quadratic:2', type: 'quadratic' },
    {
      label: '4 点 (0,0),(1,1),(2,8),(3,27)',
      pts: [real2('z1', 0, 0), real2('z2', 1, 1), real2('z3', 2, 8), real2('z4', 3, 27)],
      key: 'cubic:3',
      type: 'cubic',
    },
  ];
  for (const g of groups) {
    for (const mr of [0, 1, 3]) {
      const tag = `B-07e ${g.label} minRedundancy=${mr}`;
      const o = fitPoints(g.pts, { lockType: null, fourierTerms: null, minRedundancy: mr });
      eqCheck(`B-07e ${g.key} redundant === false`, tag, byKey(o.candidates, g.key)?.redundant, false);
      eqCheck('B-07e status === ok', tag, o.status, 'ok');
      if (o.status === 'ok') eqCheck('B-07e meta.type', tag, o.meta.type, g.type);
    }
  }
}
{
  // --- B-07f 插值 notes ---
  const pts = [real2('f1', 1, 2), real2('f2', 1, 2), real2('f3', 2, 4)];
  const tag = 'B-07f B-03 点集 (1,2),(1,2),(2,4)（去重后 n=2）';
  const o = fitPoints(pts, AUTO);
  const NOTE = '点数等于参数数，结果为插值，外推不可靠';
  const lin = byKey(o.candidates, 'linear:1');
  eqCheck('B-07f 2 点一次候选 notes 含插值提示', tag, lin?.notes.some((s) => s.includes(NOTE)), true);
  eqCheck('B-07f 2 点一次候选 redundant === false（多项式豁免）', tag, lin?.redundant, false);
  const n = 2;
  const offenders = o.candidates.filter((c) => c.applicable && c.paramCount === n && !c.notes.some((s) => s.includes(NOTE)));
  eqCheck('B-07f 全部 n === paramCount 的 applicable 候选均含插值提示', tag, offenders.length, 0);
  if (o.status === 'ok') eqCheck('B-07f meta.type', tag, o.meta.type, 'linear');
}
{
  // --- B-08 阈值边界自洽 ---
  const pts = [
    real2('t1', 1, -8.722),
    real2('t2', 2, -8.585),
    real2('t3', 3, -8.821),
    real2('t4', 4, -8.909),
    real2('t5', 5, -8.802),
    real2('t6', 6, -8.859),
    real2('t7', 7, -8.752),
    real2('t8', 8, -8.647),
    real2('t9', 9, -8.805),
    real2('t10', 10, -8.871),
  ];
  const tag = 'B-08 nrmse ≈ 0.01 附近 10 点';
  const o = fitPoints(pts, AUTO);
  const applicable = o.candidates.filter((c) => c.applicable);
  let bad1 = 0;
  let bad2 = 0;
  for (const c of applicable) {
    const v = c.nrmse ?? Number.NaN;
    const lhs1 = v <= FIT_THRESHOLDS.ACCEPT_NRMSE;
    const rhs1 = c.confidence === 'exact' || c.confidence === 'accepted';
    if (lhs1 !== rhs1) bad1 += 1;
    const lhs2 = v > FIT_THRESHOLDS.ACCEPT_NRMSE && v <= FIT_THRESHOLDS.FAIL_NRMSE;
    const rhs2 = c.confidence === 'low';
    if (lhs2 !== rhs2) bad2 += 1;
  }
  eqCheck('B-08 (nrmse ≤ 0.01) ⇔ (confidence ∈ {exact, accepted}) 违例数', tag, bad1, 0);
  eqCheck('B-08 (0.01 < nrmse ≤ 0.05) ⇔ (confidence === low) 违例数', tag, bad2, 0);
  console.log(
    `  B-08 applicable 候选 ${applicable.length} 条：${applicable
      .map((c) => `${c.key}:${String(c.nrmse)}:${String(c.confidence)}`)
      .join(' | ')}`,
  );
}
{
  // --- B-11 / B-11b / B-11c / B-12 ---
  const nonMono = [real2('n1', 0, 0), real2('n2', 1, 1), real2('n3', 2, -1), real2('n4', 3, 2)];
  {
    const tag = "B-11 lockType='inverse' 非单调";
    const o = fitPoints(nonMono, { lockType: 'inverse', fourierTerms: null });
    eqCheck('B-11 status', tag, o.status, 'failed');
    if (o.status === 'failed') {
      eqCheck('B-11 reason', tag, o.reason, 'lock-unsatisfiable');
      eqCheck('B-11 best === null', tag, o.best, null);
    }
    eqCheck('B-11 候选 skipReason', tag, o.candidates[0]?.skipReason, 'not-monotonic');
  }
  const four = [real2('q1', 0, 0), real2('q2', 1, 1), real2('q3', 2, 8), real2('q4', 3, 27)];
  {
    const tag = "B-11b lockType='cubic' 恰好 4 点";
    const o = fitPoints(four, { lockType: 'cubic', fourierTerms: null });
    eqCheck('B-11b status', tag, o.status, 'ok');
    eqCheck('B-11b 候选 redundant === false（锁定强制 minRedundancy=0）', tag, o.candidates[0]?.redundant, false);
    if (o.status === 'ok') eqCheck('B-11b meta.type', tag, o.meta.type, 'cubic');
  }
  {
    const tag = "B-11c lockType='cubic' + minRedundancy=3 + 恰好 4 点";
    const o = fitPoints(four, { lockType: 'cubic', fourierTerms: null, minRedundancy: 3 });
    eqCheck('B-11c 候选 redundant === false（调用方传的 3 被忽略）', tag, o.candidates[0]?.redundant, false);
    eqCheck('B-11c status', tag, o.status, 'ok');
    if (o.status === 'ok') eqCheck('B-11c meta.type', tag, o.meta.type, 'cubic');
  }
  {
    const tag = "B-12 lockType='fourier' fourierTerms=2 n=5";
    const pts = [real2('w1', 0, 0), real2('w2', 1, 1), real2('w3', 2, 0), real2('w4', 3, -1), real2('w5', 4, 0)];
    const o = fitPoints(pts, { lockType: 'fourier', fourierTerms: 2 });
    eqCheck('B-12 只产出 K=2 一条候选', tag, o.candidates.length, 1);
    eqCheck('B-12 候选 terms', tag, o.candidates[0]?.terms, 2);
    eqCheck('B-12 候选 paramCount', tag, o.candidates[0]?.paramCount, 5);
    eqCheck('B-12 候选 redundant === false（锁定强制 minRedundancy=0）', tag, o.candidates[0]?.redundant, false);
  }
}
{
  // --- B-13 全零 y ---
  const tag = 'B-13 (-1,0),(0,0),(1,0)';
  const o = fitPoints([real2('s1', -1, 0), real2('s2', 0, 0), real2('s3', 1, 0)], AUTO);
  const p = preprocess([real2('s1', -1, 0), real2('s2', 0, 0), real2('s3', 1, 0)]);
  eqCheck('B-13 scaleY === 1', tag, p.scaleY, 1);
  const konst = byKey(o.candidates, 'constant');
  eqCheck('B-13 常数 confidence', tag, konst?.confidence, 'exact');
  eqCheck('B-13 常数 r2 === 1', tag, konst?.r2, 1);
}
{
  // --- B-14 极大尺度 ---
  const pts = [real2('m1', 0, 1e9), real2('m2', 1, 500000500), real2('m3', 2, 0)];
  const tag = 'B-14 y ≈ 1e9';
  const o = fitPoints(pts, AUTO);
  if (o.status === 'ok') {
    eqCheck('B-14 meta.scale === 1e9', tag, o.meta.scale, 1e9);
    numCheck('B-14 meta.epsilon === 1e3', tag, o.meta.epsilon, 1e3, 1);
    eqCheck('B-14 meta.confidence（绝对误差 333 ≤ ε=1e3 → 相对容差生效）', tag, o.meta.confidence, 'exact');
    report(
      'B-14 相对容差生效（maxResidual 绝对值远大于 1e-6 固定容差，但 ≤ ε = 1e3）',
      o.meta.maxResidual > 1e-6 && o.meta.maxResidual <= 1e3,
      `输入 ${tag} 实得 maxResidual = ${o.meta.maxResidual}（期望 > 1e-6 且 ≤ 1e3）`,
    );
  } else {
    report('B-14 status', false, `输入 ${tag} 实得 ${o.status}（期望 ok）`);
  }
}

// ============================================================
// 四、异常用例（应抛 AppError：同时校验 code 与消息子串）
// ============================================================
console.log('\n四、异常用例（应抛 AppError）:');
{
  const pts = [real2('v1', 0, 1), real2('v2', 1, 3), real2('v3', 2, 5)];
  const SUB = '拟合参数非法';
  const CODE = 'FIT_OPTION_INVALID';
  expectAppError('B-07d minRedundancy = -1', '-1', () => fitPoints(pts, { lockType: null, fourierTerms: null, minRedundancy: -1 }), CODE, SUB);
  expectAppError('B-07d minRedundancy = 1.5', '1.5', () => fitPoints(pts, { lockType: null, fourierTerms: null, minRedundancy: 1.5 }), CODE, SUB);
  expectAppError('B-07d minRedundancy = NaN', 'NaN', () => fitPoints(pts, { lockType: null, fourierTerms: null, minRedundancy: Number.NaN }), CODE, SUB);
  expectAppError('B-12b lockType=linear + fourierTerms=2', "lockType='linear', fourierTerms=2", () => fitPoints(pts, { lockType: 'linear', fourierTerms: 2 }), CODE, SUB);
  expectAppError('校验1 options = null', 'options=null', () => fitPoints(pts, null as unknown as FitOptions), CODE, SUB);
  expectAppError('校验1 lockType 非法', "lockType='foo'", () => fitPoints(pts, { lockType: 'foo' as unknown as null, fourierTerms: null }), CODE, SUB);
  expectAppError('校验3 fourierTerms = undefined', 'undefined', () => fitPoints(pts, { lockType: 'fourier', fourierTerms: undefined as unknown as null }), CODE, SUB);
  expectAppError('校验3 fourierTerms = 0', '0', () => fitPoints(pts, { lockType: 'fourier', fourierTerms: 0 }), CODE, SUB);
  expectAppError('校验3 fourierTerms = 9', '9', () => fitPoints(pts, { lockType: 'fourier', fourierTerms: 9 }), CODE, SUB);
  expectAppError(
    '校验顺序：options 校验先于 preprocess（points 非法也报 FIT_OPTION_INVALID）',
    'points=null + fourierTerms 冲突',
    () => fitPoints(null as unknown as readonly RawPoint[], { lockType: 'linear', fourierTerms: 2 }),
    CODE,
    SUB,
  );
  // 合法边界不抛错
  let ok = true;
  try {
    fitPoints(pts, { lockType: null, fourierTerms: null, minRedundancy: 0 });
    fitPoints(pts, { lockType: 'fourier', fourierTerms: 1 });
    fitPoints(pts, { lockType: 'fourier', fourierTerms: 8 });
  } catch {
    ok = false;
  }
  eqCheck('合法边界（minRedundancy=0 / fourierTerms=1 / fourierTerms=8）不抛错', '边界值', ok, true);
}

// ============================================================
// 五、B-07g 手工构造候选直接调 rankCandidates
// ============================================================
console.log('\n五、B-07g 冗余候选不进低可信池（直接调 rankCandidates）:');
{
  const base: CandidateRecord = {
    key: 'elementary:manual',
    type: 'elementary',
    order: null,
    terms: null,
    template: 'sin',
    paramCount: 3,
    applicable: true,
    skipReason: null,
    nrmse: 0.03,
    maxResidual: 0.03,
    r2: 0.9,
    confidence: 'low',
    redundant: true,
    coefficients: [
      { name: 'a', value: 1 },
      { name: 'b', value: 1 },
      { name: 'c', value: 0 },
    ],
    expression: 'y = 1*sin(1*x + 0)',
    domain: null,
    notes: [],
    scale: 1,
    epsilon: 1e-6,
  };
  const tag = 'B-07g 手工候选列表';
  const o1: FitOutcome = rankCandidates([base], undefined, AUTO, 10);
  eqCheck('B-07g redundant=true → status === failed（不是 low）', tag, o1.status, 'failed');
  const o2: FitOutcome = rankCandidates([{ ...base, redundant: false }], undefined, AUTO, 10);
  eqCheck('B-07g redundant=false → status === low', tag, o2.status, 'low');
  if (o2.status === 'low') {
    eqCheck('B-07g meta.confidence', tag, o2.meta.confidence, 'low');
    eqCheck('B-07g meta.notes 追加「低可信度」', tag, o2.meta.notes.includes('低可信度'), true);
    eqCheck('B-07g meta.pointCount', tag, o2.meta.pointCount, 10);
    eqCheck('B-07g meta.domain 兜底全 null', tag, JSON.stringify(o2.meta.domain), '{"xMin":null,"xMax":null,"yMin":null,"yMax":null}');
  }
  // 空候选列表 → failed + best null
  const o3 = rankCandidates([], undefined, AUTO, 0);
  eqCheck('B-07g 空候选列表 → failed', tag, o3.status, 'failed');
  if (o3.status === 'failed') {
    eqCheck('B-07g 空候选列表 reason', tag, o3.reason, 'empty-points');
    eqCheck('B-07g 空候选列表 best === null', tag, o3.best, null);
  }
}

// ============================================================
// 六、ctx 口径核验（每类各用自己的 ctx，契约 C-18）
// ============================================================
console.log('\n六、ctx 口径核验（契约 C-18：每类各构自己的 ctx）:');
{
  const pts = [real2('k1', 0, 0), real2('k2', 2, 1), real2('k3', 6, 2), real2('k4', 12, 3), real2('k5', 20, 4)];
  const tag = 'ctx 核验 (0,0),(2,1),(6,2),(12,3),(20,4)';
  const p: Preprocessed = preprocess(pts);
  const o = fitPoints(pts, AUTO);
  let scaleBad = 0;
  let epsBad = 0;
  for (const c of o.candidates) {
    if (c.scale !== scaleFor(c.type, p)) scaleBad += 1;
    if (c.epsilon !== FIT_THRESHOLDS.EPSILON_SCALE * c.scale) epsBad += 1;
  }
  eqCheck('ctx 核验 全部候选 scale === scaleFor(c.type, p)', tag, scaleBad, 0);
  eqCheck('ctx 核验 全部候选 epsilon === EPSILON_SCALE × scale', tag, epsBad, 0);
  const lines: string[] = [];
  for (const t of FIT_TYPE_PRIORITY) lines.push(`${t}=${scaleFor(t, p)}`);
  console.log(`  十类各自的 scale: ${lines.join(' | ')}`);
  console.log(`  Preprocessed 四尺度: scaleX=${p.scaleX} scaleY=${p.scaleY} scaleZ=${p.scaleZ} scaleW=${p.scaleW}`);
  eqCheck('ctx 核验 Preprocessed 不含单值 scale 字段', tag, 'scale' in p, false);
}

// ============================================================
// 七、可复现性
// ============================================================
console.log('\n七、可复现性（同输入连续两次 JSON.stringify 逐字节相同）:');
{
  const pts = [real2('r1', 0, 1), real2('r2', 1, 3), real2('r3', 2, 5), real2('r4', 3, 9), real2('r5', 4, 17)];
  const a = JSON.stringify(fitPoints(pts, AUTO));
  const b = JSON.stringify(fitPoints(pts, AUTO));
  eqCheck('可复现性 两次 fitPoints JSON.stringify 逐字节相同', '5 点', a === b, true);
  const pts3 = [
    real3('u1', 0, 0, 1),
    real3('u2', 1, 0, 3),
    real3('u3', 0, 1, 4),
    real3('u4', 1, 1, 6),
    real3('u5', 2, 0, 5),
    real3('u6', 0, 2, 7),
  ];
  const c1 = JSON.stringify(fitPoints(pts3, AUTO));
  const c2 = JSON.stringify(fitPoints(pts3, AUTO));
  eqCheck('可复现性 real3 两次逐字节相同', 'real3 6 点', c1 === c2, true);
}

// ============================================================
// 八、随机排序自洽（确定性 LCG，不用 Math.random）
// ============================================================
console.log('\n八、随机排序自洽（确定性 LCG，150 组）:');
{
  let seed = 20261219;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let okCount = 0;
  let lowCount = 0;
  let failedCount = 0;
  let mismatch = 0;
  const TOTAL = 150;
  for (let t = 0; t < TOTAL; t++) {
    const n = Math.floor(next() * 12); // 0..11
    const pts: RawPoint[] = [];
    const mode = t % 3; // 0/1 → real2，2 → real3
    for (let i = 0; i < n; i++) {
      const x = Math.round((i + 1) * 100) / 100;
      const y = Math.round((next() * 20 - 10) * 1000) / 1000;
      if (mode === 2) {
        pts.push(real3(`rnd-${t}-${i}`, x, y, Math.round((next() * 20 - 10) * 1000) / 1000));
      } else {
        pts.push(real2(`rnd-${t}-${i}`, x, y));
      }
    }
    const o = fitPoints(pts, AUTO);
    const pool = poolOf(o.candidates);
    const low = lowPoolOf(o.candidates);
    const nn = preprocess(pts).n;
    let ok = false;
    if (pool.length > 0) {
      const picked = pickMin(pool, rankKey);
      ok =
        o.status === 'ok' &&
        picked !== undefined &&
        o.meta.type === picked.type &&
        o.meta.order === picked.order &&
        o.meta.terms === picked.terms &&
        o.meta.template === picked.template &&
        o.meta.expression === picked.expression &&
        o.meta.nrmse === picked.nrmse;
      if (o.status === 'ok') okCount += 1;
    } else if (low.length > 0) {
      const picked = pickMin(low, rankKey);
      ok =
        o.status === 'low' &&
        picked !== undefined &&
        o.meta.type === picked.type &&
        o.meta.order === picked.order &&
        o.meta.terms === picked.terms &&
        o.meta.template === picked.template &&
        o.meta.expression === picked.expression;
      if (o.status === 'low') lowCount += 1;
    } else {
      const usable = o.candidates.filter((c) => c.applicable && c.nrmse !== null);
      const bestPicked = pickMin(usable, (c) => [c.nrmse ?? Number.POSITIVE_INFINITY, c.key]);
      const expectedReason = nn === 0 ? 'empty-points' : 'all-over-threshold';
      ok =
        o.status === 'failed' &&
        o.reason === expectedReason &&
        ((o.best === null && bestPicked === undefined) || (o.best !== null && bestPicked !== undefined && o.best.key === bestPicked.key));
      if (o.status === 'failed') failedCount += 1;
    }
    if (!ok) {
      mismatch += 1;
      if (mismatch <= 5) {
        console.log(`  随机自洽不一致 #${t}：n=${n} status=${o.status} pool=${pool.length} low=${low.length}`);
      }
    }
  }
  report(
    '随机排序自洽 150 组（status 与池判定自洽、meta 对应 pickMin）',
    mismatch === 0,
    `不一致 ${mismatch} 组（ok=${okCount} low=${lowCount} failed=${failedCount}）`,
  );
}

// ============================================================
// 九、参数说明 + 汇总
// ============================================================
console.log('\n参数说明：');
console.log('本模块 debug 模式支持参数：无（用例内置）');
console.log(`断言统计：共 ${totalCount} 条，失败 ${failCount} 条`);

if (failCount === 0) {
  console.log('全部断言通过');
} else {
  console.log(`断言失败 ${failCount} 条:`);
  for (const f of failureList) {
    console.log(`  - ${f}`);
  }
}
