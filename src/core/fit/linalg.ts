// src/core/fit/linalg.ts — 数值工具（唯一真源：API.md §5.3 三个函数签名逐字实现）
// 数值口径遵循 DATA.md §11：线性最小二乘一律 Householder QR、不用正规方程；秩亏 → singular；
// 无随机数、无时间依赖。入参不可变遵循 CONTRACT.md §7：内部一律拷贝，返回新对象。
// 自定口径（均为对文档的细化，不改变对外语义）：
// 1. levenbergMarquardt 的 opts 两字段可选，缺省取 appMeta.FIT_THRESHOLDS.LM_MAX_ITER / LM_TOL
//    —— 这是对 API.md §5.3 必填 opts 签名的超集扩展；传完整 opts 时行为与文档签名完全一致。
// 2. solveLeastSquaresQR 秩亏判定：|R_ii| ≤ 1e-12 × max_j ‖A_j‖₂（参考尺度取 A 的最大列 2-范数，
//    与 b 无关，避免右端尺度污染秩判定）。欠定（m < n）、空矩阵、含 NaN/Inf 一律归入 singular。
// 3. LM 差分步长 h_j = 1e-7 × max(1, |p_j|)（向前有限差分）；阻尼矩阵 D = diag(JᵀJ)；
//    λ 初始 1e-3，成功步 ×0.1 / 失败步 ×10，上限 1e8（λ 到上限仍失败则终止，converged=false）；
//    收敛判据：‖δ‖₂ ≤ tol × max(1, ‖p‖₂) 或 cost 相对下降 ≤ tol（cost < 1 时退化为绝对口径）。
//    QR 解线性子问题失败（含奇异）、Jacobian 或试步残差含 NaN/Inf 均视为失败步。
import { FIT_THRESHOLDS } from '../appMeta';

const SINGULAR: { ok: false; reason: 'singular' } = { ok: false, reason: 'singular' };

/** QR 秩亏相对容差（相对 A 的最大列范数） */
const QR_RANK_RTOL = 1e-12;
/** Jacobi 特征分解收敛相对阈值（相对 AᵀA 的 Frobenius 范数）与 sweep 上限 */
const JACOBI_RTOL = 1e-14;
const JACOBI_MAX_SWEEPS = 100;
/** LM 向前差分相对步长 */
const FD_REL_STEP = 1e-7;
/** LM 阻尼策略常量 */
const LM_LAMBDA0 = 1e-3;
const LM_LAMBDA_MAX = 1e8;
const LM_LAMBDA_UP = 10;
const LM_LAMBDA_DOWN = 0.1;

function allFinite(v: readonly number[]): boolean {
  for (const x of v) {
    if (!Number.isFinite(x)) return false;
  }
  return true;
}

/** 对称写入 M[i][j] = M[j][i] = value（i === j 时只写一处） */
function setSym(M: number[][], i: number, j: number, value: number): void {
  const rowI = M[i];
  if (rowI !== undefined) rowI[j] = value;
  if (i !== j) {
    const rowJ = M[j];
    if (rowJ !== undefined) rowJ[i] = value;
  }
}

/**
 * Householder QR 最小二乘求解。对增广矩阵 [A | b] 逐列构造 Reflecter 消元，
 * 消元后右侧列即 Qᵀb，对前 p 列的 R 回代得解；全程不用正规方程 AᵀA。
 */
export function solveLeastSquaresQR(A: number[][], b: number[]): { ok: true; x: number[] } | { ok: false; reason: 'singular' } {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  if (m === 0 || n === 0 || m < n || b.length !== m) return SINGULAR;
  if (!allFinite(b)) return SINGULAR;
  // 增广拷贝 [A | b]，入参不可变
  const W: number[][] = [];
  for (let i = 0; i < m; i++) {
    const row = A[i];
    if (row === undefined || row.length !== n || !allFinite(row)) return SINGULAR;
    W.push([...row, b[i] ?? 0]);
  }
  // 参考尺度：A 的最大列 2-范数
  let refScale = 0;
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = 0; i < m; i++) s += (W[i]?.[j] ?? 0) ** 2;
    refScale = Math.max(refScale, Math.sqrt(s));
  }
  const rankTol = QR_RANK_RTOL * refScale;
  // Householder 消元（列主元不必；每列构造 Reflecter，同时作用于增广列）
  for (let k = 0; k < n && k < m - 1; k++) {
    let colNorm2 = 0;
    for (let i = k; i < m; i++) colNorm2 += (W[i]?.[k] ?? 0) ** 2;
    const colNorm = Math.sqrt(colNorm2);
    if (colNorm === 0) continue; // 该列已天然上三角；对角为零由秩亏判定捕获
    const x0 = W[k]?.[k] ?? 0;
    const alpha = x0 >= 0 ? -colNorm : colNorm;
    const v0 = x0 - alpha; // v = x − α·e₁，v₀ = x₀ − α 恒非零
    const v: number[] = new Array<number>(m - k).fill(0);
    v[0] = v0;
    let vNorm2 = v0 * v0;
    for (let i = k + 1; i < m; i++) {
      const vi = W[i]?.[k] ?? 0;
      v[i - k] = vi;
      vNorm2 += vi * vi;
    }
    const beta = 2 / vNorm2;
    for (let j = k; j <= n; j++) { // j = n 为增广列（b）
      let dot = 0;
      for (let i = k; i < m; i++) dot += (v[i - k] ?? 0) * (W[i]?.[j] ?? 0);
      const f = beta * dot;
      for (let i = k; i < m; i++) {
        const wi = W[i];
        if (wi !== undefined) wi[j] = (wi[j] ?? 0) - (v[i - k] ?? 0) * f;
      }
    }
  }
  // 秩亏判定：R 的前 n 个对角元（相对口径）
  for (let i = 0; i < n; i++) {
    const dii = W[i]?.[i] ?? 0;
    if (Math.abs(dii) <= rankTol) return SINGULAR;
  }
  // 回代：R₁·x = (Qᵀb) 前 n 个分量
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const wi = W[i];
    if (wi === undefined) return SINGULAR;
    let sum = wi[n] ?? 0;
    for (let j = i + 1; j < n; j++) sum -= (wi[j] ?? 0) * (x[j] ?? 0);
    x[i] = sum / (wi[i] ?? 1); // wi[i] 已通过对角非零判定
  }
  return { ok: true, x };
}

/**
 * 最小奇异值与对应奇异向量：对 AᵀA 做对称 Jacobi 特征分解
 * （固定字典序扫描 (i, j)、固定相对收敛阈值 1e-14、最多 100 sweep，确定性），
 * 返回最小特征值对应的归一化特征向量（符号约定：最大绝对分量 > 0，绝对值并列取最先出现的索引）
 * 与 sigma = sqrt(max(0, λmin))。用途：隐函数 MᵀM 最小特征向量（契约 C-9，归一化 ‖a‖ = 1）。
 */
export function smallestSingularVector(A: number[][]): { vector: number[]; sigma: number } | null {
  const m = A.length;
  const n = A[0]?.length ?? 0;
  if (m === 0 || n === 0) return null;
  // M = AᵀA（对称半正定）
  const M: number[][] = [];
  for (let i = 0; i < n; i++) M.push(new Array<number>(n).fill(0));
  for (let r = 0; r < m; r++) {
    const row = A[r];
    if (row === undefined || row.length !== n || !allFinite(row)) return null;
    for (let i = 0; i < n; i++) {
      const ri = row[i] ?? 0;
      if (ri === 0) continue;
      const mi = M[i];
      if (mi === undefined) return null; // M 为本函数自建定长矩阵，不会发生
      for (let j = 0; j < n; j++) mi[j] = (mi[j] ?? 0) + ri * (row[j] ?? 0);
    }
  }
  let scale2 = 0;
  for (const rowM of M) {
    for (const v of rowM) scale2 += v * v;
  }
  const thresh = JACOBI_RTOL * Math.sqrt(scale2);
  const V: number[][] = [];
  for (let i = 0; i < n; i++) {
    const rowV = new Array<number>(n).fill(0);
    rowV[i] = 1;
    V.push(rowV);
  }
  // 循环 Jacobi：M' = RᵀMR，R 为 (i, j) 平面旋转；V' = VR 累积特征向量
  for (let sweep = 0; sweep < JACOBI_MAX_SWEEPS; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) off = Math.max(off, Math.abs(M[i]?.[j] ?? 0));
    }
    if (off <= thresh) break;
    for (let i = 0; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const apq = M[i]?.[j] ?? 0;
        if (Math.abs(apq) <= thresh) continue;
        const app = M[i]?.[i] ?? 0;
        const aqq = M[j]?.[j] ?? 0;
        // 对称 Schur：τ = (aqq − app) / (2·apq)，取模较小的旋转角 t
        const tau = (aqq - app) / (2 * apq);
        const t = (tau >= 0 ? 1 : -1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          if (k === i || k === j) continue;
          const akp = M[k]?.[i] ?? 0;
          const akq = M[k]?.[j] ?? 0;
          setSym(M, k, i, c * akp - s * akq);
          setSym(M, k, j, s * akp + c * akq);
        }
        setSym(M, i, i, c * c * app - 2 * s * c * apq + s * s * aqq);
        setSym(M, j, j, s * s * app + 2 * s * c * apq + c * c * aqq);
        setSym(M, i, j, 0);
        for (let k = 0; k < n; k++) {
          const vk = V[k];
          if (vk !== undefined) {
            const vkp = vk[i] ?? 0;
            const vkq = vk[j] ?? 0;
            vk[i] = c * vkp - s * vkq;
            vk[j] = s * vkp + c * vkq;
          }
        }
      }
    }
  }
  // 最小特征值（并列取最小索引，确定性）
  let minIdx = 0;
  let minVal = M[0]?.[0] ?? 0;
  for (let i = 1; i < n; i++) {
    const di = M[i]?.[i] ?? 0;
    if (di < minVal) {
      minVal = di;
      minIdx = i;
    }
  }
  const sigma = Math.sqrt(Math.max(0, minVal));
  // 特征向量归一化 + 固定符号约定
  const vec: number[] = [];
  let vecNorm2 = 0;
  for (let k = 0; k < n; k++) {
    const vk = V[k]?.[minIdx] ?? 0;
    vec.push(vk);
    vecNorm2 += vk * vk;
  }
  const vecNorm = Math.sqrt(vecNorm2);
  if (vecNorm === 0) return null;
  let maxIdx = 0;
  let maxAbs = 0;
  for (let k = 0; k < n; k++) {
    const a = Math.abs(vec[k] ?? 0);
    if (a > maxAbs) {
      maxAbs = a;
      maxIdx = k;
    }
  }
  const flip = (vec[maxIdx] ?? 0) < 0 ? -1 : 1;
  const vector = vec.map((v) => (flip * v) / vecNorm);
  return { vector, sigma };
}

/**
 * Levenberg–Marquardt。数值 Jacobian（向前差分），每步解 (JᵀJ + λ·diag(JᵀJ))·δ = −Jᵀr
 * （复用内部 Householder QR，不用 Cramer / 法方程裸除）。opts 可选，缺省取 appMeta 常量
 * （见文件头自定口径 1）。iterations 为实际执行的主循环次数（含失败步）。
 */
export function levenbergMarquardt(
  residual: (p: number[]) => number[],
  p0: number[],
  opts?: { maxIter?: number; tol?: number },
): { converged: boolean; params: number[]; iterations: number } {
  const maxIter = opts?.maxIter ?? FIT_THRESHOLDS.LM_MAX_ITER;
  const tol = opts?.tol ?? FIT_THRESHOLDS.LM_TOL;
  let p = [...p0]; // 入参不可变
  const n = p.length;
  let r = residual(p);
  if (!allFinite(p) || !allFinite(r)) {
    return { converged: false, params: p, iterations: 0 };
  }
  let cost = 0;
  for (const v of r) cost += v * v;
  let lambda = LM_LAMBDA0;
  let iterations = 0;
  let converged = false;

  for (let iter = 1; iter <= maxIter; iter++) {
    iterations = iter;
    const mRes = r.length;
    // 数值 Jacobian：h_j = 1e-7 × max(1, |p_j|)，按列存储（Jcol[j][i] = ∂r_i/∂p_j）
    let jacFailed = false;
    const Jcol: number[][] = [];
    for (let j = 0; j < n; j++) {
      const pj = p[j] ?? 0;
      const h = FD_REL_STEP * Math.max(1, Math.abs(pj));
      const pt = [...p];
      pt[j] = pj + h;
      const rt = residual(pt);
      if (!allFinite(rt) || rt.length !== mRes) {
        jacFailed = true;
        break;
      }
      const col = new Array<number>(mRes).fill(0);
      for (let i = 0; i < mRes; i++) col[i] = ((rt[i] ?? 0) - (r[i] ?? 0)) / h;
      Jcol.push(col);
    }
    if (jacFailed) {
      // Jacobian 求值失败：视为失败步，λ ×10 重试或终止
      if (lambda >= LM_LAMBDA_MAX) break;
      lambda = Math.min(lambda * LM_LAMBDA_UP, LM_LAMBDA_MAX);
      continue;
    }
    // H = JᵀJ，g = Jᵀr
    const g = new Array<number>(n).fill(0);
    const H: number[][] = [];
    for (let a = 0; a < n; a++) H.push(new Array<number>(n).fill(0));
    for (let a = 0; a < n; a++) {
      const colA = Jcol[a] ?? [];
      let ga = 0;
      for (let i = 0; i < mRes; i++) ga += (colA[i] ?? 0) * (r[i] ?? 0);
      g[a] = ga;
      for (let b2 = a; b2 < n; b2++) {
        const colB = Jcol[b2] ?? [];
        let hab = 0;
        for (let i = 0; i < mRes; i++) hab += (colA[i] ?? 0) * (colB[i] ?? 0);
        setSym(H, a, b2, hab);
      }
    }
    // 梯度为零 → 已驻点（n = 0 时 g 为空亦走此分支）
    let gNorm2 = 0;
    for (const v of g) gNorm2 += v * v;
    if (gNorm2 === 0) {
      converged = true;
      break;
    }
    // 解 (H + λ·diag(H))·δ = −g（D 取 JᵀJ 对角；复用内部 QR；系统奇异 → 失败步）
    const sys: number[][] = [];
    for (let a = 0; a < n; a++) {
      const row = new Array<number>(n).fill(0);
      for (let b2 = 0; b2 < n; b2++) row[b2] = H[a]?.[b2] ?? 0;
      row[a] = (row[a] ?? 0) + lambda * (H[a]?.[a] ?? 0);
      sys.push(row);
    }
    const sol = solveLeastSquaresQR(sys, g.map((v) => -v));
    if (!sol.ok) {
      if (lambda >= LM_LAMBDA_MAX) break;
      lambda = Math.min(lambda * LM_LAMBDA_UP, LM_LAMBDA_MAX);
      continue;
    }
    const delta = sol.x;
    const pTrial = p.map((v, j) => v + (delta[j] ?? 0));
    const rTrial = residual(pTrial);
    let costTrial = NaN;
    if (allFinite(rTrial) && rTrial.length === mRes) {
      costTrial = 0;
      for (const v of rTrial) costTrial += v * v;
    }
    // 失败步（残差非有限 / 无下降）：λ ×10，λ 到上限仍失败则终止
    if (!Number.isFinite(costTrial) || costTrial >= cost) {
      if (lambda >= LM_LAMBDA_MAX) break;
      lambda = Math.min(lambda * LM_LAMBDA_UP, LM_LAMBDA_MAX);
      continue;
    }
    // 成功步：收敛判据 ‖δ‖₂ ≤ tol·max(1,‖p‖₂) 或 cost 相对下降 ≤ tol
    let dNorm2 = 0;
    let pNorm2 = 0;
    for (let j = 0; j < n; j++) {
      dNorm2 += (delta[j] ?? 0) ** 2;
      pNorm2 += (p[j] ?? 0) ** 2;
    }
    const dropOk = cost - costTrial <= tol * Math.max(1, cost);
    if (Math.sqrt(dNorm2) <= tol * Math.max(1, Math.sqrt(pNorm2)) || dropOk) {
      converged = true;
      p = pTrial;
      r = rTrial;
      cost = costTrial;
      break;
    }
    p = pTrial;
    r = rTrial;
    cost = costTrial;
    lambda *= LM_LAMBDA_DOWN;
  }
  return { converged, params: p, iterations };
}
