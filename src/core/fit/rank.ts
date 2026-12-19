// src/core/fit/rank.ts — T2.10 排序与主流程（DATA.md §6.3 / §6.4，API.md §5.1，契约 C-1 / C-2 / C-12 / C-13 / C-18）
// 口径要点（顺序写死，不得调换）：
// - fitPoints：① options 校验（进入求解前，全部抛 AppError(FIT_OPTION_INVALID)，消息必含「拟合参数非法」；
//   抛错时不产生任何候选记录）→ ② preprocess（CO-ORD_INVALID / KIND_MIXED 原样上抛，不 catch）
//   → ③ redundancyMin（锁定强制 0，忽略调用方值，C-13）→ ④ 每类各构自己的 ctx（C-18，禁止一个 ctx 走到底）
//   → ⑤ 自动模式按 FIT_TYPE_PRIORITY 逐类调 solver 并按序聚合；锁定模式只调该类型 solver
//   → ⑥ n === 0 时聚合层按 type 去重收敛为每类第一条（TEST.md B-04「十条」口径；multivariate / complex
//   在 n < 4 时各返回阶 1 / 阶 2 两条，直接聚合会得到 12 条，本轮不改 solver，故在聚合层收敛）
//   → ⑦ rankCandidates。
// - solver 永不抛错；不可解返回 applicable=false + skipReason；H-11 淘汰口径为
//   applicable=true && confidence=null && skipReason='residual-over-threshold'（nrmse 仍非 null）。
// - rankCandidates 逐字实现 DATA.md §6.3：自动采用池 → 低可信池（C-2）→ 失败兜底（C-12，best 按 nrmse 最小取）。
//   冗余候选既不进自动采用池也不进低可信池（契约 C-1，TEST.md B-07g），但保留在 candidates 中。
// - 池成员用 isSolved 类型守卫收窄（不改变磁盘行为，只为类型安全）；domain 可为 null（elementary 即 null），
//   不写进守卫。
// - meta / notes / candidates 双层 Object.freeze（与既有模块冻结惯例一致）；coefficients 保持引用不复制
//   （契约 C-16：渲染一律用系数双精度直接求值）。
// - ctx 入参保留 DATA.md §6.3 签名兼容，当前实现不参与计算；fitPoints 调用时传 undefined（不存在「一个」ctx）。
import { FIT_TYPE, FIT_TYPE_PRIORITY, FIT_THRESHOLDS, LIMITS } from '../appMeta';
import { AppError, ERROR_CODE } from '../errors';
import { solveComplex } from './complex';
import { solveFourier } from './fourier';
import { solveImplicit } from './implicit';
import { solveInverse } from './inverse';
import { solveMultivariate } from './multivariate';
import { solveConstant, solvePolynomial } from './polynomial';
import { preprocess, scaleFor } from './preprocess';
import { solveElementary } from './templates';
import type {
  CandidateRecord,
  Domain,
  FailReason,
  FitConfidence,
  FitMeta,
  FitOptions,
  FitOutcome,
  FitType,
  RawPoint,
  SolveContext,
} from './types';

/** 参数校验失败统一抛错（API.md §5.1：消息必含「拟合参数非法」） */
function invalidOption(reason: string): AppError {
  return new AppError(ERROR_CODE.FIT_OPTION_INVALID, `拟合参数非法：${reason}`);
}

/**
 * ① options 校验（顺序固定：1 → 2 → 3 → 4；全部在进入求解前完成，抛错时不得产生任何候选记录）。
 * 1. options 非对象 / null，或 lockType 不是 null 且不在 FIT_TYPE_PRIORITY 中
 * 2. minRedundancy !== undefined 且不是非负整数（Number.isInteger(v) && v >= 0）
 * 3. fourierTerms !== null 且不是 1..8 的整数（undefined 亦非法）
 * 4. fourierTerms !== null && lockType !== 'fourier'（不静默忽略，契约 C-13）
 */
function assertOptions(options: FitOptions): void {
  if (typeof options !== 'object' || options === null) {
    throw invalidOption('options 必须是非空对象');
  }
  const lockType = options.lockType;
  if (lockType !== null && !FIT_TYPE_PRIORITY.includes(lockType)) {
    throw invalidOption(`lockType 必须是 null 或十类拟合类型之一（实得 ${String(lockType)}）`);
  }
  const minRedundancy = options.minRedundancy;
  if (minRedundancy !== undefined && !(Number.isInteger(minRedundancy) && minRedundancy >= 0)) {
    throw invalidOption(`minRedundancy 必须是非负整数（实得 ${String(minRedundancy)}）`);
  }
  const fourierTerms = options.fourierTerms;
  if (
    fourierTerms !== null &&
    !(
      Number.isInteger(fourierTerms) &&
      fourierTerms >= LIMITS.FOURIER_MIN_TERMS &&
      fourierTerms <= LIMITS.FOURIER_MAX_TERMS
    )
  ) {
    throw invalidOption(
      `fourierTerms 必须是 null 或 ${LIMITS.FOURIER_MIN_TERMS}..${LIMITS.FOURIER_MAX_TERMS} 的整数（实得 ${String(fourierTerms)}）`,
    );
  }
  if (fourierTerms !== null && lockType !== FIT_TYPE.FOURIER) {
    throw invalidOption('fourierTerms 非 null 时 lockType 必须是 fourier（不静默忽略，契约 C-13）');
  }
}

/** 单类求解分发：返回该类型的全部候选记录（不可解记录同样返回） */
function solveType(
  type: FitType,
  ctx: SolveContext,
  points: readonly RawPoint[],
  fourierTerms: number | null,
): readonly CandidateRecord[] {
  switch (type) {
    case FIT_TYPE.CONSTANT:
      return [solveConstant(ctx, points)];
    case FIT_TYPE.LINEAR:
      return [solvePolynomial(ctx, points, 1)];
    case FIT_TYPE.QUADRATIC:
      return [solvePolynomial(ctx, points, 2)];
    case FIT_TYPE.CUBIC:
      return [solvePolynomial(ctx, points, 3)];
    case FIT_TYPE.ELEMENTARY:
      return solveElementary(ctx, points);
    case FIT_TYPE.INVERSE:
      return [solveInverse(ctx, points)];
    case FIT_TYPE.IMPLICIT:
      return [solveImplicit(ctx, points)];
    case FIT_TYPE.FOURIER:
      return solveFourier(ctx, points, fourierTerms);
    case FIT_TYPE.MULTIVARIATE:
      return solveMultivariate(ctx, points);
    case FIT_TYPE.COMPLEX:
      return solveComplex(ctx, points);
  }
}

/** 排序键元素：数字比大小，字符串用 < / > 字典序（DATA.md §6.3） */
type KeyPart = number | string;

/** 字典序逐元素比较；<0 表示 a 更小 */
function compareKeys(a: readonly KeyPart[], b: readonly KeyPart[]): number {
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

/** 在 key 数组上做字典序逐元素比较，返回唯一最小者（列表非空时；空列表属调用方 bug，抛错） */
function pickMin<T>(list: readonly T[], keyFn: (item: T) => readonly KeyPart[]): T {
  let best: T | undefined;
  let bestKey: readonly KeyPart[] | undefined;
  let found = false;
  for (const item of list) {
    const key = keyFn(item);
    if (!found || (bestKey !== undefined && compareKeys(key, bestKey) < 0)) {
      best = item;
      bestKey = key;
      found = true;
    }
  }
  if (!found || best === undefined) {
    throw new AppError(ERROR_CODE.FIT_OPTION_INVALID, '排序入参非法：候选列表为空，无法取最小者');
  }
  return best;
}

/** DATA.md §6.3 排序键：类型优先级 → paramCount → order → terms → nrmse → key */
function keyOf(c: CandidateRecord): readonly KeyPart[] {
  return [
    FIT_TYPE_PRIORITY.indexOf(c.type),
    c.paramCount,
    c.order ?? -1,
    c.terms ?? -1,
    c.nrmse ?? Number.POSITIVE_INFINITY,
    c.key,
  ];
}

/** 失败兜底键（契约 C-12：按 nrmse 最小取，与自动采用池的优先级规则不同） */
function bestKeyOf(c: CandidateRecord): readonly KeyPart[] {
  return [c.nrmse ?? Number.POSITIVE_INFINITY, c.key];
}

/** 已求解候选的类型收窄（FitMeta 要求这些字段非空；domain 可为 null，不进守卫） */
interface SolvedCandidate extends CandidateRecord {
  nrmse: number;
  maxResidual: number;
  r2: number;
  confidence: FitConfidence;
  expression: string;
}

function isSolved(c: CandidateRecord): c is SolvedCandidate {
  return (
    c.applicable &&
    c.nrmse !== null &&
    c.maxResidual !== null &&
    c.r2 !== null &&
    c.confidence !== null &&
    c.expression !== null
  );
}

/** 全 null 定义域（elementary 候选 domain 为 null 时的兜底） */
function globalDomain(): Domain {
  return Object.freeze({ xMin: null, xMax: null, yMin: null, yMax: null });
}

/** CandidateRecord → FitMeta（契约 C-2：confidence==='low' 时 notes 追加「低可信度」；C-18：带本次 scale/epsilon） */
function toMeta(c: SolvedCandidate, n: number): FitMeta {
  const notes = c.confidence === 'low' ? [...c.notes, '低可信度'] : [...c.notes];
  const meta: FitMeta = {
    type: c.type,
    order: c.order,
    terms: c.terms,
    template: c.template,
    coefficients: c.coefficients, // 保持引用，不复制（契约 C-16）
    r2: c.r2,
    nrmse: c.nrmse,
    maxResidual: c.maxResidual,
    domain: c.domain ?? globalDomain(),
    expression: c.expression,
    notes: Object.freeze(notes),
    confidence: c.confidence,
    pointCount: n,
    scale: c.scale,
    epsilon: c.epsilon,
  };
  return Object.freeze(meta);
}

/**
 * 排序（DATA.md §6.3 逐字实现）。
 * @param ctx 保留 DATA.md §6.3 签名兼容；当前实现不参与计算，fitPoints 传 undefined。
 * @param n   预处理后的有效点数（Preprocessed.n），FitMeta.pointCount 必填故显式入参。
 */
export function rankCandidates(
  candidates: readonly CandidateRecord[],
  ctx: SolveContext | undefined,
  options: FitOptions,
  n: number,
): FitOutcome {
  void ctx; // 签名保留，当前实现不参与计算
  const frozenCandidates = Object.freeze([...candidates]);
  const solved = candidates.filter(isSolved);

  // 1. 自动采用池：可解 + 冗余自由度充足 + 残差达标
  const pool = solved.filter(
    (c) => !c.redundant && (c.confidence === 'exact' || c.confidence === 'accepted'),
  );
  if (pool.length > 0) {
    const outcome: FitOutcome = {
      status: 'ok',
      meta: toMeta(pickMin(pool, keyOf), n),
      candidates: frozenCandidates,
    };
    Object.freeze(outcome);
    return outcome;
  }

  // 2. 低可信池（契约 C-2）：不弹窗，自动采用并标记低可信度；冗余候选同样排除（契约 C-1）
  const lowPool = solved.filter((c) => !c.redundant && c.confidence === 'low');
  if (lowPool.length > 0) {
    const outcome: FitOutcome = {
      status: 'low',
      meta: toMeta(pickMin(lowPool, keyOf), n),
      candidates: frozenCandidates,
    };
    Object.freeze(outcome);
    return outcome;
  }

  // 3. 失败：保留残差最小者作为「当前最优」供弹窗选项一使用（契约 C-12）
  const usable = candidates.filter((c) => c.applicable && c.nrmse !== null);
  const best = usable.length > 0 ? pickMin(usable, bestKeyOf) : null;
  const reason: FailReason =
    options.lockType !== null ? 'lock-unsatisfiable' : n === 0 ? 'empty-points' : 'all-over-threshold';
  const outcome: FitOutcome = {
    status: 'failed',
    best,
    candidates: frozenCandidates,
    reason,
  };
  Object.freeze(outcome);
  return outcome;
}

/**
 * 拟合主入口（API.md §5.1）。
 * 步骤顺序写死：① options 校验 → ② preprocess → ③ redundancyMin → ④ 每类各构自己的 ctx
 * → ⑤ 逐类调 solver 聚合 → ⑥ n === 0 聚合层按 type 收敛 → ⑦ rankCandidates。
 */
export function fitPoints(points: readonly RawPoint[], options: FitOptions): FitOutcome {
  // ① options 校验（进入求解前；抛错时不得产生任何候选记录）
  assertOptions(options);

  // ② 预处理（CO-ORD_INVALID / KIND_MIXED 原样上抛，不 catch）
  const p = preprocess(points);

  // ③ 冗余下限：锁定强制 0，忽略调用方值（契约 C-13 硬规则）
  const redundancyMin =
    options.lockType !== null ? 0 : (options.minRedundancy ?? FIT_THRESHOLDS.REDUNDANCY_MIN);

  // ④ 每类各构自己的 ctx（契约 C-18：禁止一个 ctx 走到底）
  const ctxFor = (type: FitType): SolveContext => {
    const scale = scaleFor(type, p);
    return {
      scale,
      epsilon: FIT_THRESHOLDS.EPSILON_SCALE * scale,
      acceptNrmse: FIT_THRESHOLDS.ACCEPT_NRMSE,
      failNrmse: FIT_THRESHOLDS.FAIL_NRMSE,
      redundancyMin,
    };
  };

  // ⑤ 逐类调 solver，按 FIT_TYPE_PRIORITY 顺序聚合
  const collected: CandidateRecord[] = [];
  if (options.lockType !== null) {
    const type = options.lockType;
    collected.push(...solveType(type, ctxFor(type), p.points, options.fourierTerms));
  } else {
    for (const type of FIT_TYPE_PRIORITY) {
      collected.push(...solveType(type, ctxFor(type), p.points, options.fourierTerms));
    }
  }

  // ⑥ 空点集口径（TEST.md B-04）：n === 0 时按 type 去重、每类只保留第一条记录
  let aggregated: readonly CandidateRecord[] = collected;
  if (p.n === 0) {
    const seen = new Set<FitType>();
    const firsts: CandidateRecord[] = [];
    for (const c of collected) {
      if (!seen.has(c.type)) {
        seen.add(c.type);
        firsts.push(c);
      }
    }
    aggregated = firsts;
  }

  // ⑦ 排序
  return rankCandidates(aggregated, undefined, options, p.n);
}
