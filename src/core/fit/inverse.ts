// src/core/fit/inverse.ts — T2.6 反函数 solver（DATA.md §4.4 / API.md §5.2 / 契约 C-18 / C-8 / C-3）
// 规范口径：
// - 导出签名（API.md §5.2 原文）：solveInverse(ctx, points) → CandidateRecord（单条记录），恒不抛错。
// - 前置检查顺序（TEST.md B-01 / DATA §4 通用规则）：① points 为空 → 'points-insufficient'；points[0].kind
//   （real3 → 'no-third-dimension' / complex → 'not-complex'）→ ② n < 3 → 'points-insufficient'
//   → ③ 含非有限 x/y 分量 → 'degenerate'（沿 polynomial.ts 防御口径）→ ④ yRange === 0 → 'y-range-zero'
//   （契约 C-3，TEST.md B-02b）。自定口径：yRange 取全体点 y 的极差（DATA §4.4「自变量 y 全相同」的
//   可判定化），非仅首尾两点——首尾 y 相等但中间不同时判 not-monotonic 而非 y-range-zero。
//   前置级守卫记录口径与 templates.ts preRecord 一致：type='inverse'、order=null、template=null、terms=null、
//   paramCount=0、applicable=false、nrmse/maxResidual/r2/confidence=null、coefficients=[]、expression=null、
//   domain=null、redundant = n < ctx.redundancyMin、scale/epsilon 沿 ctx。
// - 输入变换：构造交换点集 x↔y 互换（id/kind 保留，以 y 为自变量、x 为因变量），并按交换后 x（=原 y）
//   升序 → 交换后 y（=原 x）升序 → id 的 preprocess 同款全序重排（自定口径）：solveElementary 依赖
//   「points 已按 x 排序」取 xMin/xMax，递减单调数据按原 x 排序后交换 x 降序，必须重排否则模板初值网格失效。
// - g 候选池（契约 C-18 硬要求）：solvePolynomial(ctx, swapped, 1/2/3) 三阶 + solveElementary(ctx, swapped)
//   十七模板，全部传同一 ctx——ctx.scale 已是 scaleFor('inverse') = scaleX（内部求解的因变量是 x），
//   绝不改用 scaleY、不调 scaleFor、不新造 ctx。取 applicable === true 的记录为合法 g（含 confidence===null
//   的 residual-over-threshold 记录，使淘汰状态透传，H-11）。
// - 单调性过滤（DATA §4.4 两条）：
//   ① 数据层：points 按 y 升序后相邻 x 差分符号一致且无零差分，不满足 → 单条 'not-monotonic' 记录
//     （applicable=false、nrmse=null，TEST.md B-11 口径；status='failed' / 'lock-unsatisfiable' 属 rank 层
//     T2.10，本层不感知）。
//   ② 模型层：对每个 g 在 [yMin, yMax]（数据 y 值域）上取 M = max(3n, 32) 个采样点，中心差分求 g'(y)，
//     步长 h = 1e-6·max(1, yRange)（自定口径写死）；要求 g' 全程有限、不变号且 |g'| 不为零（任一采样
//     g' 为 0 或非有限 → 不单调）。两条任一不满足的 g 剔除；全部 g 被剔 → 单条 'not-monotonic' 记录。
// - 唯一 g 挑选（docs 未明说挑选规则，自定确定性口径）：幸存 g 按 nrmse 升序 → paramCount 升序 →
//   key 字典序取最小（nrmse null 视为 +∞，防御性口径——applicable 记录实际恒非 null）。
// - 组装：type='inverse'、key='inverse'、order = 多项式 g 的 1/2/3（模板 g 为 null）、template = 模板 g 的
//   模板名（多项式 g 为 null）、terms=null、paramCount = g 的参数数、coefficients 沿用 g（多项式 a0..a3 /
//   模板 a,b,c）、nrmse/maxResidual/r2/confidence 沿用 g（残差口径天然一致：g(y_i) − x_i，scale 已是 20 类）；
//   confidence===null → skipReason='residual-over-threshold' 且 applicable=true（H-11），否则 skipReason=null、
//   applicable=true；redundant = n < paramCount + ctx.redundancyMin；scale/epsilon 沿 ctx（C-18 传导）。
// - domain：yMin/yMax = 数据 y 值域；xMin/xMax = g(yMin)/g(yMax) 按大小排好（递减 g 则 xMin 取大端）。
// - 表达式（契约 C-8）：一次 g → `y = (x - a0)/a1` 数值化（单调过滤保证 a1 ≠ 0）；二次 g → 判别式
//   D(x) = a1² − 4·a2·(a0 − x)（x 的线性函数）在数据 x 值域两端点与中点非负、且所选支预测落在
//   [yMin − ε, yMax + ε]（ε = ctx.epsilon，自定容差口径，吸收精确拟合的浮点噪声）内才反解，写
//   `y = (−a1 ± sqrt(D))/(2·a2)`；取支规则（自定确定性口径）：在数据 x 中点处取距数据 y 中点更近的根，
//   并列取 + 支；三次与全部模板 g → 不反解，写 `x = <g(y) 表达式>` 参数式且 notes 追加
//   「参数形式：x = g(y)」（C-8 卡片注明；二次反解条件不满足同样落参数式；二次 a2 === 0 时单调过滤
//   不排除其线性化，防御性落参数式）。6 位有效数字格式沿用 templates.ts / implicit.ts 同款 fmt6。
// - notes：n === paramCount → 「点数等于参数数，结果为插值，外推不可靠」；redundant → 「插值解，自由度为 0」；
//   恒追加「inverse: true」（DATA §8.2）；参数式 → 「参数形式：x = g(y)」。
// - 模板 g 数值求值：CandidateRecord 不携带模型函数且 templates.ts 不导出模板定义（禁改其文件），故按
//   模板名在本文件重建 17 个模型表达式（与 templates.ts TEMPLATE_DEFS.model 逐字一致）；未知模板名 →
//   NaN → 视为不单调（防御）。模板参数式展示串直接复用 g.expression：模板 expression 恒以 'y = ' 开头、
//   数值经 fmt6 不含字母 x，剥前缀后 RHS 的 x→y 字符替换安全（自定口径）。
// - 约束：不抛错（意外路径归入 'degenerate' 守卫记录）；只读 ctx；不修改入参；无随机数、无时钟；
//   返回记录与内嵌数组 Object.freeze（CONTRACT 快照冻结）。
import { FIT_TYPE, POINT_KIND } from '../appMeta';
import { solvePolynomial } from './polynomial';
import { solveElementary } from './templates';
import type { CandidateRecord, Coefficient, Domain, RawPoint, SolveContext } from './types';

/** 最低点数（DATA §4.4：需求 7.2） */
const MIN_POINTS = 3;
/** 模型层单调性采样点数：M = max(3n, 32)（DATA §4.4） */
const MONO_MIN_SAMPLES = 32;
/** 模型层中心差分步长系数：h = 1e-6·max(1, yRange)（自定口径） */
const MONO_DERIV_STEP_REL = 1e-6;

/** n === paramCount 时的固定提示（与 polynomial.ts / implicit.ts 同文案） */
const INTERPOLATION_NOTE = '点数等于参数数，结果为插值，外推不可靠';
/** redundant === true 时的固定提示（与 polynomial.ts / implicit.ts 同文案） */
const REDUNDANT_NOTE = '插值解，自由度为 0';
/** 反函数标记（DATA §8.2） */
const INVERSE_NOTE = 'inverse: true';
/** 参数式说明（契约 C-8：卡片注明参数形式） */
const PARAM_FORM_NOTE = '参数形式：x = g(y)';

/** 6 位有效数字并去除尾随零（DATA §11 数值展示口径，与 templates.ts / implicit.ts 同款） */
function fmt6(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  return String(Number(v.toPrecision(6)));
}

/** 双层冻结：记录本身 + 内嵌 coefficients / notes / domain 对象（CONTRACT 快照冻结） */
function freezeRecord(r: CandidateRecord): CandidateRecord {
  return Object.freeze({
    ...r,
    coefficients: Object.freeze([...r.coefficients]),
    notes: Object.freeze([...r.notes]),
    domain: r.domain === null ? null : Object.freeze({ ...r.domain }),
  });
}

/** 前置级守卫 / not-monotonic 记录：applicable=false、指标全 null、coefficients 空、paramCount=0 */
function guardRecord(ctx: SolveContext, n: number, skipReason: CandidateRecord['skipReason']): CandidateRecord {
  return freezeRecord({
    key: 'inverse',
    type: FIT_TYPE.INVERSE,
    order: null,
    terms: null,
    template: null,
    paramCount: 0,
    applicable: false,
    skipReason,
    nrmse: null,
    maxResidual: null,
    r2: null,
    confidence: null,
    redundant: n < ctx.redundancyMin,
    coefficients: [],
    expression: null,
    domain: null,
    notes: [],
    scale: ctx.scale,
    epsilon: ctx.epsilon,
  });
}

/**
 * 交换点集：x↔y 互换（id/kind 保留），并按交换后 x（=原 y）升序 → 交换后 y（=原 x）升序 → id
 * 的 preprocess 同款全序重排（理由见文件头）。不修改入参（map 产出新对象）。
 */
function swapPoints(points: readonly RawPoint[]): RawPoint[] {
  const swapped = points.map((p) => ({ id: p.id, kind: p.kind, x: p.y, y: p.x }));
  swapped.sort((a, b) => {
    if (a.x !== b.x) return a.x - b.x;
    if (a.y !== b.y) return a.y - b.y;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
  return swapped;
}

/** 数据层单调性（DATA §4.4 ①）：按 y 升序后相邻 x 差分符号一致且无零差分 → 方向 ±1，否则 null */
function dataMonotonicDir(points: readonly RawPoint[]): 1 | -1 | null {
  const byY = [...points].sort((a, b) => {
    if (a.y !== b.y) return a.y - b.y;
    if (a.x !== b.x) return a.x - b.x;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
  let sign: 1 | -1 | 0 = 0;
  for (let i = 0; i + 1 < byY.length; i++) {
    const d = (byY[i + 1]?.x ?? 0) - (byY[i]?.x ?? 0);
    if (d === 0) return null;
    const s: 1 | -1 = d > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return null;
  }
  return sign === 0 ? null : sign;
}

/** 多项式 g 在 y 处的值：g(y) = Σ_{j=0..order} a_j·y^j（系数按 a0..a3 顺序） */
function polyGValue(order: number, coeffs: readonly Coefficient[], y: number): number {
  let v = 0;
  let pow = 1;
  for (let j = 0; j <= order; j++) {
    v += (coeffs[j]?.value ?? 0) * pow;
    pow *= y;
  }
  return v;
}

/**
 * 模板 g 在 y 处的值（与 templates.ts TEMPLATE_DEFS.model 逐字一致；参数按 a,b,c 顺序）。
 * 未知模板名 → NaN（防御，正常不可达）。
 */
function templateGValue(template: string, coeffs: readonly Coefficient[], y: number): number {
  const a = coeffs[0]?.value ?? 0;
  const b = coeffs[1]?.value ?? 0;
  const c = coeffs[2]?.value ?? 0;
  switch (template) {
    case 'power':
      return a * Math.pow(y, b);
    case 'exp':
      return a * Math.exp(b * y);
    case 'log':
      return a * Math.log(y) + b;
    case 'recip':
      return a / y + b;
    case 'gauss':
      return a * Math.exp(-(b * y * y));
    case 'sin':
      return a * Math.sin(b * y + c);
    case 'cos':
      return a * Math.cos(b * y + c);
    case 'tan':
      return a * Math.tan(b * y + c);
    case 'asin':
      return a * Math.asin(b * y) + c;
    case 'acos':
      return a * Math.acos(b * y) + c;
    case 'atan':
      return a * Math.atan(b * y) + c;
    case 'sinh':
      return a * Math.sinh(b * y) + c;
    case 'cosh':
      return a * Math.cosh(b * y) + c;
    case 'tanh':
      return a * Math.tanh(b * y) + c;
    case 'logistic':
      return a / (1 + Math.exp(-b * y)) + c;
    case 'rational':
      return (a * y) / (b * y + c);
    case 'recipShift':
      return a / (y + b) + c;
    default:
      return Number.NaN;
  }
}

/** g 在 y 处的值：多项式 g 按 order、模板 g 按模板名；两者皆缺 → NaN（防御） */
function gValue(g: CandidateRecord, y: number): number {
  if (g.order !== null) return polyGValue(g.order, g.coefficients, y);
  if (g.template !== null) return templateGValue(g.template, g.coefficients, y);
  return Number.NaN;
}

/**
 * 模型层单调性（DATA §4.4 ②）：[yMin, yMax] 上 M = max(3n, 32) 个采样点中心差分求 g'(y)，
 * 步长 h = 1e-6·max(1, yRange)；g' 全程有限、不变号且 |g'| 不为零 → 方向 ±1，否则 null。
 */
function modelMonotonicDir(g: CandidateRecord, n: number, yMin: number, yMax: number): 1 | -1 | null {
  const m = Math.max(3 * n, MONO_MIN_SAMPLES);
  const range = yMax - yMin;
  const h = MONO_DERIV_STEP_REL * Math.max(1, range);
  let sign: 1 | -1 | 0 = 0;
  for (let j = 0; j < m; j++) {
    const y = yMin + (range * j) / (m - 1);
    const gp = (gValue(g, y + h) - gValue(g, y - h)) / (2 * h);
    if (!Number.isFinite(gp) || gp === 0) return null;
    const s: 1 | -1 = gp > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return null;
  }
  return sign === 0 ? null : sign;
}

/** y 基多项式参数式（x = a_k·y^k + … + a0；风格沿 polynomial.ts polyExpression：每项都写、负号 " - "） */
function polyParamExpression(coeffs: readonly number[]): string {
  const k = coeffs.length - 1;
  let maxAbs = 0;
  for (const v of coeffs) maxAbs = Math.max(maxAbs, Math.abs(v));
  const zeroTol = maxAbs * 1e-12;
  let expr = 'x = ';
  for (let i = k; i >= 0; i--) {
    const raw = coeffs[i] ?? 0;
    const v = Math.abs(raw) <= zeroTol ? 0 : raw;
    const abs = Math.abs(v);
    const term = i === 0 ? fmt6(abs) : i === 1 ? `${fmt6(abs)}*y` : `${fmt6(abs)}*y^${i}`;
    if (i === k) {
      expr += v < 0 ? `-${term}` : term;
    } else {
      expr += v < 0 ? ` - ${term}` : ` + ${term}`;
    }
  }
  return expr;
}

/** 模板 g 参数式：复用 g.expression（恒 'y = ' 开头），剥前缀后 RHS 的 x→y 替换（fmt6 数值串不含 x） */
function templateParamExpression(g: CandidateRecord): string {
  const expr = g.expression;
  if (expr === null || !expr.startsWith('y = ')) return 'x = g(y)'; // 防御（17 模板 expression 恒以 'y = ' 开头）
  return `x = ${expr.slice(4).replace(/x/g, 'y')}`;
}

/**
 * 反函数 solver（API.md §5.2 签名；DATA.md §4.4 流程，单条记录）。
 * 前置检查顺序硬要求（TEST.md B-01：单点必须 points-insufficient，先于极差判定；B-04：每类一条
 * applicable=false 记录）。g 候选池复用 solvePolynomial / solveElementary 且传同一 ctx（契约 C-18）。
 */
export function solveInverse(ctx: SolveContext, points: readonly RawPoint[]): CandidateRecord {
  const n = points.length;
  const first = n > 0 ? points[0] : undefined;
  try {
    // ① kind 门槛（契约 C-15：反函数仅对 real2 求解）；空集 → points-insufficient
    if (first === undefined) {
      return guardRecord(ctx, n, 'points-insufficient');
    }
    if (first.kind === POINT_KIND.REAL3) {
      return guardRecord(ctx, n, 'no-third-dimension');
    }
    if (first.kind === POINT_KIND.COMPLEX) {
      return guardRecord(ctx, n, 'not-complex');
    }
    // ② 最低点数（需求 7.2 / DATA §4.4；B-01：先于极差判定）
    if (n < MIN_POINTS) {
      return guardRecord(ctx, n, 'points-insufficient');
    }
    // ③ 非有限 x/y 分量（沿 polynomial.ts 防御口径）
    for (const p of points) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        return guardRecord(ctx, n, 'degenerate');
      }
    }
    // 数据 y 值域 / x 值域（自算统计量，非「尺度」口径）
    let yMin = Number.POSITIVE_INFINITY;
    let yMax = Number.NEGATIVE_INFINITY;
    let xMinData = Number.POSITIVE_INFINITY;
    let xMaxData = Number.NEGATIVE_INFINITY;
    for (const p of points) {
      yMin = Math.min(yMin, p.y);
      yMax = Math.max(yMax, p.y);
      xMinData = Math.min(xMinData, p.x);
      xMaxData = Math.max(xMaxData, p.x);
    }
    // ④ 自变量 y 极差为零（契约 C-3 / B-02b；DATA §4.4「自变量 y 全相同」取全体极差，见文件头）
    if (yMax === yMin) {
      return guardRecord(ctx, n, 'y-range-zero');
    }
    // 数据层单调性（DATA §4.4 ①）；不满足 → 单条 not-monotonic
    if (dataMonotonicDir(points) === null) {
      return guardRecord(ctx, n, 'not-monotonic');
    }
    // 输入变换 + g 候选池（契约 C-18：全部传同一 ctx）
    const swapped = swapPoints(points);
    const pool: CandidateRecord[] = [];
    for (const order of [1, 2, 3] as const) {
      const rec = solvePolynomial(ctx, swapped, order);
      if (rec.applicable) pool.push(rec);
    }
    for (const rec of solveElementary(ctx, swapped)) {
      if (rec.applicable) pool.push(rec);
    }
    // 模型层单调性过滤（DATA §4.4 ②）；全部被剔 → 单条 not-monotonic
    const survivors: { g: CandidateRecord; dir: 1 | -1 }[] = [];
    for (const g of pool) {
      const dir = modelMonotonicDir(g, n, yMin, yMax);
      if (dir !== null) survivors.push({ g, dir });
    }
    if (survivors.length === 0) {
      return guardRecord(ctx, n, 'not-monotonic');
    }
    // 唯一 g 挑选（自定确定性口径，见文件头）：nrmse 升序 → paramCount 升序 → key 字典序
    survivors.sort((a, b) => {
      const na = a.g.nrmse ?? Number.POSITIVE_INFINITY;
      const nb = b.g.nrmse ?? Number.POSITIVE_INFINITY;
      if (na !== nb) return na - nb;
      if (a.g.paramCount !== b.g.paramCount) return a.g.paramCount - b.g.paramCount;
      if (a.g.key !== b.g.key) return a.g.key < b.g.key ? -1 : 1;
      return 0;
    });
    const best = survivors[0];
    if (best === undefined) {
      return guardRecord(ctx, n, 'not-monotonic'); // 防御（survivors.length > 0 已保证）
    }
    const g = best.g;

    // domain（DATA §4.4）：yMin/yMax = 数据 y 值域；xMin/xMax = g(yMin)/g(yMax) 按大小排好
    const gLo = gValue(g, yMin);
    const gHi = gValue(g, yMax);
    const domain: Domain = {
      xMin: Math.min(gLo, gHi),
      xMax: Math.max(gLo, gHi),
      yMin,
      yMax,
    };

    // 表达式（契约 C-8）
    const redundant = n < g.paramCount + ctx.redundancyMin;
    let expression: string;
    let paramForm = false;
    if (g.order === 1) {
      // 一次：y = (x − a0)/a1 数值化（单调过滤保证 a1 ≠ 0）
      const a0 = g.coefficients[0]?.value ?? 0;
      const a1 = g.coefficients[1]?.value ?? 0;
      expression = `y = (x - ${fmt6(a0)})/${fmt6(a1)}`;
    } else if (g.order === 2 && (g.coefficients[2]?.value ?? 0) !== 0) {
      // 二次：判别式在数据 x 值域两端点与中点非负、所选支预测落在数据 y 值域内才反解
      const a0 = g.coefficients[0]?.value ?? 0;
      const a1 = g.coefficients[1]?.value ?? 0;
      const a2 = g.coefficients[2]?.value ?? 0;
      const xMid = (xMinData + xMaxData) / 2;
      const yMid = (yMin + yMax) / 2;
      const dMid = a1 * a1 - 4 * a2 * (a0 - xMid);
      let plusBranch = true;
      if (dMid >= 0) {
        const sMid = Math.sqrt(dMid);
        const yPlus = (-a1 + sMid) / (2 * a2);
        const yMinus = (-a1 - sMid) / (2 * a2);
        // 取支（自定确定性口径）：距数据 y 中点更近的根，并列取 + 支
        plusBranch = Math.abs(yPlus - yMid) <= Math.abs(yMinus - yMid);
      }
      const sign = plusBranch ? 1 : -1;
      let invertible = true;
      const tol = ctx.epsilon; // 自定容差：吸收精确拟合的浮点噪声
      for (const x of [xMinData, xMid, xMaxData]) {
        const d = a1 * a1 - 4 * a2 * (a0 - x);
        if (!(d >= 0)) {
          invertible = false;
          break;
        }
        const yPred = (-a1 + sign * Math.sqrt(d)) / (2 * a2);
        if (!(yPred >= yMin - tol && yPred <= yMax + tol)) {
          invertible = false;
          break;
        }
      }
      if (invertible) {
        const signStr = plusBranch ? '+' : '-';
        expression = `y = (${fmt6(-a1)} ${signStr} sqrt(${fmt6(a1 * a1)} - 4*${fmt6(a2)}*(${fmt6(a0)} - x)))/(2*${fmt6(a2)})`;
      } else {
        paramForm = true;
        expression = polyParamExpression([a0, a1, a2]);
      }
    } else {
      // 三次与全部模板 g：不反解（契约 C-8），写参数式
      paramForm = true;
      if (g.order === 3) {
        expression = polyParamExpression([
          g.coefficients[0]?.value ?? 0,
          g.coefficients[1]?.value ?? 0,
          g.coefficients[2]?.value ?? 0,
          g.coefficients[3]?.value ?? 0,
        ]);
      } else {
        expression = templateParamExpression(g);
      }
    }

    // notes（DATA §8.2 / 契约 C-1 / C-8）
    const notes: string[] = [];
    if (n === g.paramCount) notes.push(INTERPOLATION_NOTE);
    if (redundant) notes.push(REDUNDANT_NOTE);
    notes.push(INVERSE_NOTE);
    if (paramForm) notes.push(PARAM_FORM_NOTE);

    // 组装（H-11 淘汰口径：confidence===null → applicable=true + skipReason='residual-over-threshold'）
    const over = g.confidence === null;
    return freezeRecord({
      key: 'inverse',
      type: FIT_TYPE.INVERSE,
      order: g.order,
      terms: null,
      template: g.template,
      paramCount: g.paramCount,
      applicable: true,
      skipReason: over ? 'residual-over-threshold' : null,
      nrmse: g.nrmse,
      maxResidual: g.maxResidual,
      r2: g.r2,
      confidence: g.confidence,
      redundant,
      coefficients: [...g.coefficients],
      expression,
      domain,
      notes,
      scale: ctx.scale,
      epsilon: ctx.epsilon,
    });
  } catch {
    // 全函数不抛错（API §5.2 约定）：任何意外路径归入 degenerate 守卫记录
    return guardRecord(ctx, n, 'degenerate');
  }
}
