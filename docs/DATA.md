# DATA.md — 数据结构与算法（FuncTrace v1.0）

> 上游：`API.md`（函数签名）、`SPEC.md`（功能编号）、需求 v1.5 第 5/6/7/16 章
> 下游：`TEST.md`（黄金样例）、`TASKS.md`（模块拆分）、`CONTRACT.md`（裁定编号 C-n）

---

## 1. 函数表达式语法

### 1.1 输入语法子集

| 项 | 规则 |
|---|---|
| 前缀 | 可选 `y =`、`f(x) =`、`z =`、`w =`（大小写不敏感，允许首尾空白）；提交前剥离，结果存 `normalized` |
| 变量 | `real2` 单元仅允许 `x`；`real3` 允许 `x`、`y`；`complex` 允许 `z`（复数） |
| 运算符 | `+ - * / ^`，一元负号；隐式乘法由 math.js 处理（`2x` 合法） |
| 常量 | `pi`、`e`（math.js 内置） |
| 函数白名单 | `sin cos tan asin acos atan sinh cosh tanh exp ln log sqrt abs sign floor ceil round min max pow` |
| 禁止 | 赋值语句、矩阵/数组、字符串、单位、导数/积分、函数定义、`import`、任意自定义标识符 |
| 输出 | `ParsedExpression.evaluate(vars)` 对非法定义域返回 `NaN`，**不抛错** |

### 1.2 错误分型

- math.js 解析失败（括号/运算符不匹配）→ `EXPR_SYNTAX`
- 解析成功但含白名单外符号或函数名 → `EXPR_UNKNOWN_SYMBOL`（`detail.symbol` 记录首个未知符号）
- 空串 / 仅前缀 → `EXPR_SYNTAX`

### 1.3 渲染求值约定

| 项 | 约定 |
|---|---|
| 曲线求值 | 用 `ParsedExpression.evaluate`，**不** parse 表达式字符串重新求值（拟合曲线用系数直接算，见 §8.4） |
| 间断 | `m = max(median(有限 |Δy_i|), 1e-12)`；`NaN`/`±Infinity` 必断；`|Δy_i| > jumpFactor × m`（`jumpFactor` 默认 4）断开（契约 C-23） |
| 视口裁剪 | 仅在 `[view.xMin, view.xMax]` 内采样；`maxSegments` 拖动期间取 256，停止后取 2048 |
| 采样分布 | 在视口 x 区间内均匀取 `maxSegments+1` 个端点；密集处不做自适应加密（v1.0 不做） |

---

## 2. 打点数据结构

### 2.1 `RawPoint`

```ts
interface RawPoint {
  id: string;      // 单元内唯一；创建时由调用方给（core 不生成随机 id）
  kind: PointKind; // 'real2' | 'real3' | 'complex'
  x: number; y: number;
  z?: number;              // 仅 real3
  wRe?: number; wIm?: number; // 仅 complex
}
```

| kind | 语义 | 允许字段 |
|---|---|---|
| `real2` | 二维实坐标点（默认，绝大多数场景） | `x`, `y` |
| `real3` | 三维点（多元拟合输入） | `x`, `y`, `z` |
| `complex` | 复数对：z = x + i·y，w = wRe + i·wIm | `x`, `y`, `wRe`, `wIm` |

**契约 C-5：同一函数单元内所有点 `kind` 必须一致**，混合时 `preprocess` 抛 `AppError(KIND_MIXED)`。

### 2.2 重复点判定

两点判为重复，当且仅当 `kind` 相同且**该 kind 的全部数值分量 `===` 相等**（`real2` 比 x,y；`real3` 比 x,y,z；`complex` 比 x,y,wRe,wIm）。重复时保留首次出现的一条，调用方提示「已存在」（需求 6.2）。

### 2.3 排序（全序，保证可复现）

主键 `x` 升序 → 次键 `y` 升序 → 次键 `id` 字典序升序。排序必须是稳定且与输入顺序无关的（除 id 相同的非法情形）。

### 2.4 渲染样式（需求 6.3）

实心圆、直径 8 逻辑像素、1.5 像素白色描边；悬停放大 + 显示坐标；选中态外扩环形高亮。v1.0 不开放自定义。

---

## 3. 预处理算法

```ts
interface Preprocessed {
  points: readonly RawPoint[];   // 已过滤、去重、排序
  n: number;
  kind: PointKind;
  // 四尺度（契约 C-18）：按候选类型的因变量取值，见 scaleFor
  scaleX: number;                // max(1, max|x|)
  scaleY: number;                // max(1, max|y|)
  scaleZ: number;                // max(1, max|z|)（real3 才有意义；其余 kind 为 1）
  scaleW: number;                // max(1, max(|wRe|, |wIm|))（complex 才有意义；其余 kind 为 1）
  xMin: number; xMax: number; xRange: number;
  yMin: number; yMax: number; yRange: number;
  cx: number;                    // x 均值（多项式归一化用，与 scaleX 无关）
  sx: number;                    // max|x − cx|（多项式归一化用；xRange = 0 时为 0）
  dropped: readonly { id: string; reason: 'non-finite' }[];
  duplicates: readonly string[]; // 被判重复而丢弃的 id
}

// 命名说明：sx 是多项式归一化参数（中心化后极差），与 scaleX 语义不同，二者并存不冲突。
function scaleFor(type: FitType, p: Preprocessed): number;
```

`scaleFor` 映射（契约 C-18）：

| 候选类型 | 尺度 |
|---|---|
| 常数 / 一次 / 二次 / 三次 / 初等复合 / 傅里叶 | `scaleY` |
| 反函数 | `scaleX`（内部求解的因变量是 x） |
| 隐函数 | `max(scaleX, scaleY)` |
| 多元 | `scaleZ` |
| 复变 | `scaleW` |

**`scaleFor` 只在 `fitPoints` 主流程调用**，用于构造 `SolveContext { scale, epsilon, … }`；**solver 只读 `ctx.scale` / `ctx.epsilon`**，禁止调用 `scaleFor`、禁止从点集自行推尺度。`solveInverse` 内部复用 `solvePolynomial` / `solveElementary` 时**直接传同一 ctx**（外层 `ctx.scale` 已是 `scaleX`）。

`Preprocessed` **不含** `scale` / `epsilon`（单值）；单值只出现在 `SolveContext`（本次求解用）与 `FitMeta` / `CandidateRecord`（本次采用者用）。

```ts
function preprocess(points: readonly RawPoint[]): Preprocessed;
```

步骤（顺序固定，错误类型可断言）：

1. **类型防御**：`!Array.isArray(points)` → `AppError(COORD_INVALID)`。
2. **非有限值过滤**：任一分量 `!Number.isFinite` 的点丢弃并记入 `dropped`（不静默丢弃）。
3. **kind 一致性**：出现两种及以上 `kind` → `AppError(KIND_MIXED)`。
4. **去重**：按 §2.2 规则，保留首次出现。
5. **排序**：按 §2.3。
6. **统计量**：`scaleX = max(1, max|x|)`；`scaleY = max(1, max|y|)`；`scaleZ = max(1, max|z|)`（非 `real3` 时取 1）；`scaleW = max(1, max(|wRe|, |wIm|))`（非 `complex` 时取 1）；`xRange = xMax − xMin`；`yRange = yMax − yMin`。
7. **归一化参数**：`cx = mean(x)`，`sx = max|x − cx|`。
8. **本次求解尺度**：`fitPoints` 逐候选类型调 `scaleFor(type, p)` 得 `ctx.scale`，`ctx.epsilon = FIT_THRESHOLDS.EPSILON_SCALE × ctx.scale`（契约 C-18）。

---

## 4. 十类候选算法

**通用规则**

- 所有 solver **不抛错**；不可解返回 `{ applicable: false, skipReason }`（需求 7.2）。
- 全部十类都要产出 `CandidateRecord`（即使 `applicable: false`），用于「当前最优」与调试输出（需求 22.2）。
- 每条候选都要计算 `nrmse`、`maxResidual`、`r2`、`paramCount`、`redundant`、`domain`、`notes`。
- `redundant = (n < paramCount + minRedundancy)`，其中 `minRedundancy = options.minRedundancy ?? FIT_THRESHOLDS.REDUNDANCY_MIN`（默认 1，可动态调整）；**常数 / 一次 / 二次 / 三次恒 `redundant = false`（多项式豁免，契约 C-1）**。
- `n === paramCount` 时 notes 追加「点数等于参数数，结果为插值，外推不可靠」（契约 C-1；多项式亦追加，但不影响 `redundant`）。
- 每条候选记录本次求解所用的 `scale` 与 `epsilon`（来自 `ctx`，契约 C-18）。
- **自变量极差为零即不可解（契约 C-3）**：一次/二次/三次/初等复合/傅里叶看 `xRange`，反函数看 `yRange`（`skipReason: 'y-range-zero'`），多元看 `xRange` 与 `yRange`，复变看 `z` 是否全同（`xRange === 0 && yRange === 0`）；隐函数不做极差判定，交给 §4.5 退化三条；常数不判。
- **kind 决定候选适用域（契约 C-15）**：常数/一次/二次/三次/初等复合/反函数/隐函数/傅里叶**仅对 `kind === 'real2'` 求解**，对 `real3` 返回 `skipReason: 'no-third-dimension'`、对 `complex` 返回 `'not-complex'`；多元仅对 `real3`、复变仅对 `complex`。理由：三维/复数点集用二维投影拟合会误导用户。

### 4.1 常数（`constant`，参数数 1）

| 项 | 内容 |
|---|---|
| 最低点数 | 1（需求 7.2）；`redundant` 恒 `false`（单点拟合常数是明确验收项） |
| 求解 | `c = mean(y)`；单点时 `c = y`（精确值） |
| 表达式 | `y = c` |
| 残差 | `r_i = y_i − c` |
| 不适用 | 无（仅 `n = 0` 时整体失败） |

### 4.2 一次 / 二次 / 三次（`linear` / `quadratic` / `cubic`）

| 项 | 内容 |
|---|---|
| 最低点数 | 一次 2、二次 3、三次 4（需求 7.2） |
| 额外不可解 | `xRange === 0` → `skipReason: 'x-range-zero'`（契约 C-3） |
| 求解 | 归一化变量 `u = (x − cx) / sx`，设计矩阵列为 `1, u, u², …, u^k`；Householder QR 最小二乘解 `c_k`；再把 `p(u)` 复合回 `x` 的标准基（见 §4.2.1） |
| 参数数 | `k + 1` |
| 表达式 | `y = a_k*x^k + … + a1*x + a0` |
| 残差 | `r_i = ŷ(x_i) − y_i` |
| 系数命名 | `a0, a1, a2, a3`（`a0` 为常数项） |

#### 4.2.1 系数回代（避免手写展开出错）

实现 `composeAffine(coeffs, a, b)`：给定 `p(u) = Σ c_k u^k` 与 `u = a·x + b`，返回 `q(x) = p(a·x + b)` 的系数。算法：对每个 `k` 累加 `c_k · (a·x + b)^k` 的二项式展开（`(a·x+b)^k` 的系数为 `C(k,i)·a^i·b^(k−i)`）。**验收要求**：回代后的 `q(x_i)` 与 `p(u_i)` 在全部数据点与 5 个抽样点上的差 ≤ ε。

### 4.3 初等复合（`elementary`，参数数 2–3）

模板族（按参数数升序，同参数数按表序）：

| 模板名 | 形式 | 参数数 | 定义域约束 | 初值策略 |
|---|---|---|---|---|
| `power` | `a*x^b` | 2 | `x > 0` | `ln y` 对 `ln x` 线性回归 |
| `exp` | `a*e^(b*x)` | 2 | `y` 同号且非零 | `ln y` 对 `x` 线性回归 |
| `log` | `a*ln(x) + b` | 2 | `x > 0` | 对 `ln x` 线性回归 |
| `recip` | `a/x + b` | 2 | `x ≠ 0` | 对 `1/x` 线性回归 |
| `gauss` | `a*e^(−b*x^2)` | 2 | `a·b > 0` | `ln y` 对 `x²` 线性回归 |
| `sin` | `a*sin(b*x + c)` | 3 | — | 频率网格 + 线性最小二乘 |
| `cos` | `a*cos(b*x + c)` | 3 | — | 同上 |
| `tan` | `a*tan(b*x + c)` | 3 | 无奇点跨越 | 同上 |
| `asin` | `a*asin(b*x) + c` | 3 | `|b·x| ≤ 1` | 网格 |
| `acos` | `a*acos(b*x) + c` | 3 | `|b·x| ≤ 1` | 网格 |
| `atan` | `a*atan(b*x) + c` | 3 | — | 网格 |
| `sinh` | `a*sinh(b*x) + c` | 3 | — | 网格 |
| `cosh` | `a*cosh(b*x) + c` | 3 | — | 网格 |
| `tanh` | `a*tanh(b*x) + c` | 3 | — | 网格 |
| `logistic` | `a/(1 + e^(−b*x)) + c` | 3 | — | 网格 |
| `rational` | `a*x/(b*x + c)` | 3 | `b·x + c ≠ 0` | 网格 |
| `recipShift` | `a/(x + b) + c` | 3 | `x + b ≠ 0` | 网格 |

**求解流程（每个模板独立一条 `CandidateRecord`）**

**前置**：`xRange === 0` → `skipReason: 'x-range-zero'`（契约 C-3）；`n < 3` → `skipReason: 'points-insufficient'`。

1. **定义域预检**：任一数据点不满足定义域约束 → 该模板 `skipReason: 'domain-violated'`。
2. **初值**：线性化策略直接给闭式初值；三角类用频率网格：
   - `b ∈ [1/(10·xRange), 10/xRange]` 对数取 40 档；
   - 每个 `b` 下 `a·sin(b·x) + a'·cos(b·x)` 做线性最小二乘取 `(a, a')`，转成 `a·sin(b·x + c)` 的 `c = atan2(a', a)`；
   - 取残差最小的 `b` 作为初值。
3. **精算**：Levenberg–Marquardt（`LM_MAX_ITER = 50`，`LM_TOL = 1e-10`），阻尼 λ 自适应（λ 初值 1e-3，成功则 ×0.1，失败则 ×10，上限 1e8）。
4. **不收敛** → `skipReason: 'not-converged'`（需求 23 风险表「非线性拟合不收敛」）。
5. **参数数**：`paramCount` = 模板参数数；`redundant = n < paramCount + minRedundancy`（契约 C-1）。

**同类型内部排序**：参数数升序 → `nrmse` 升序 → 模板名字典序（确定性）。

### 4.4 反函数（`inverse`，参数数随 g）

| 项 | 内容 |
|---|---|
| 最低点数 | 3（需求 7.2） |
| 额外不可解 | `yRange === 0`（自变量 y 全相同）→ `skipReason: 'y-range-zero'`（契约 C-3） |
| 输入变换 | 以 `y` 为自变量、`x` 为因变量，重跑 §4.2（阶 1/2/3）与 §4.3（模板族）得到 `x = g(y)`。**内部求解的因变量是 x：`ctx.scale` 必须是 `scaleFor('inverse', p) === scaleX`，`ctx.epsilon` 由该 scale 派生；内部复用 `solvePolynomial` / `solveElementary` 时直接传同一 ctx，不得自行调 `scaleFor` 或改用 `scaleY`（契约 C-18）** |
| 单调性 | ① 数据层：`y` 升序后相邻 `x` 差分符号一致；② 模型层：在 `[yMin, yMax]` 上取 `max(3n, 32)` 个采样点，`g'(y)` 不变号且 `|g'| > 0`。任一不满足 → `skipReason: 'not-monotonic'` |
| 反解 | 一次 → `y = (x − a0)/a1`；二次 → 取判别式非负且预测落在数据 y 值域内的支；三次与无解析反解的模板 → **不反解**，表达式写 `x = g(y)` 参数式 |
| 表达式 | 有解析反解写 `y = <反解式>`；否则写 `x = <g(y)>`（卡片注明参数形式） |
| 残差 | 用 `x` 方向残差 `r_i = g(y_i) − x_i` |
| 参数数 | `g` 的参数数 |
| domain | `yMin/yMax` = 数据 y 值域；`xMin/xMax` = `g(yMin)/g(yMax)`（单调确定方向） |
| 渲染 | 参数形式 `(g(y), y)`，`y ∈ [yMin, yMax]`（需求 7.9） |

### 4.5 隐函数（`implicit`，参数数 5）

| 项 | 内容 |
|---|---|
| 最低点数 | 4（需求 7.2）；自动采用另需 `n ≥ 5 + minRedundancy`（默认 6，C-1） |
| 模型 | 二元二次多项式 `F(x,y) = a0 + a1·x + a2·y + a3·x² + a4·x·y + a5·y²`，阶数上限 2 |
| 求解 | 设计矩阵 `M`（n×6）；归一化约束 `‖a‖ = 1`；取 `MᵀM` 的**最小特征值对应特征向量**（等价于最小右奇异向量） |
| 退化检查 | ① `‖a‖ < 1e-12` 或全零 → `degenerate`；② `a2 = a4 = a5 = 0`（F 不含 y）→ `degenerate`；③ F 关于 y 线性且 `a2 ≠ 0`（可写成 `y = p(x)`，与多项式候选重复）→ `degenerate` |
| 尺度 | `ctx.scale = scaleFor('implicit', p) === max(scaleX, scaleY)`；`ctx.epsilon = FIT_THRESHOLDS.EPSILON_SCALE × ctx.scale`（契约 C-18） |
| 残差 | 一阶几何距离 `d_i = |F(x_i, y_i)| / max(‖∇F(x_i, y_i)‖, 1e-9·ctx.scale)`；`nRMSE = sqrt(mean(d²)) / ctx.scale` |
| 表达式 | `F(x, y) = 0` 展开式，如 `x^2 + y^2 - 1 = 0` |
| 系数命名 | `a0 … a5`（与上式下标一致） |
| domain | 全局（`null`），渲染受视口限制 |
| 渲染 | marching squares：视口内网格步长 `max(viewW, viewH)/128`，等值线 `F = 0`，边线性插值（需求 7.9） |

### 4.6 傅里叶（`fourier`，参数数 `2K + 1`）

| 项 | 内容 |
|---|---|
| 最低点数 | 5（需求 7.2）；`xRange === 0` → `x-range-zero` |
| 区间 | `a = xMin`，`b = xMax`，`ω = 2π/(b − a)` |
| 基 | `1, cos(k·ω·(x − a)), sin(k·ω·(x − a))`，`k = 1..K` |
| K 上限 | `Kmax = min(LIMITS.FOURIER_MAX_TERMS, floor((n − 1 − minRedundancy) / 2))`（默认 `minRedundancy = 1`，即要求 `n ≥ 2K + 2`，契约 C-4） |
| 求解 | 对 `K = 1..Kmax` 逐个做 QR 最小二乘；每 K 产出一条 `CandidateRecord` |
| 取值 | 取首个 `nrmse ≤ ACCEPT_NRMSE` 的最小 K；无一满足则取 `nrmse` 最小者 |
| 表达式 | `y = a0 + Σ_{k=1..K} (c_k*cos(k*w*(x - a)) + s_k*sin(k*w*(x - a)))`，`w` 写为 `2*pi/(b-a)` 的数值 |
| domain | `{ xMin: a, xMax: b }` |
| notes | `局部拟合，仅在 x ∈ [a, b] 内有效`（需求 7.9 原文） |
| 渲染 | 仅在 `[a, b]` 内画实线，区间外不绘制 |
| 锁定 | `options.fourierTerms` 非空时只解该 K |

### 4.7 多元（`multivariate`，参数数 3 / 6）

| 项 | 内容 |
|---|---|
| 前置 | 仅 `kind === 'real3'`；否则 `skipReason: 'no-third-dimension'`（需求 7.2） |
| 最低点数 | 4（需求 7.2） |
| 额外不可解 | `xRange === 0 \|\| yRange === 0` → `skipReason: 'x-range-zero'`（契约 C-3） |
| 模型 | 阶 1：`z = a + b*x + c*y`；阶 2：`z = a + b*x + c*y + d*x² + e*x*y + f*y²` |
| 求解 | QR 最小二乘；每阶一条候选 |
| domain | 数据 `x`、`y` 范围 |
| notes | `投影维度：y = y0 截面`，`y0` = 点集 `y` 的中位数 |
| 渲染 | 二维视图绘制 `y = y0` 截面上 `z` 随 `x` 的曲线（需求 7.9） |

### 4.8 复变（`complex`，参数数 4 / 6）

| 项 | 内容 |
|---|---|
| 前置 | 仅 `kind === 'complex'`；否则 `skipReason: 'not-complex'` |
| 最低点数 | 4（需求 7.2） |
| 额外不可解 | `z` 全同（`xRange === 0 && yRange === 0`）→ `skipReason: 'x-range-zero'`（契约 C-3） |
| 模型 | `w = a + b*z`（a、b 复数，4 个实参数）；`w = a + b*z + c*z²`（6 个实参数） |
| 求解 | 把实部、虚部方程联立为实线性系统后做 QR 最小二乘 |
| domain | 数据 `z` 范围（`x`、`y` 分量） |
| notes | `投影维度：Re(z)–Re(w)` |
| 渲染 | 参数曲线或 `Re(z)–Re(w)` 投影（需求 7.9） |

---

## 5. 指标计算

| 指标 | 定义 |
|---|---|
| 残差 `r_i` | 常规类型 `r_i = ŷ(x_i) − y_i`；隐函数用几何距离 `d_i`（§4.5）；反函数用 `g(y_i) − x_i` |
| `RMSE` | `sqrt(mean(r_i²))` |
| `nRMSE`（归一化） | `RMSE / ctx.scale`，`ctx.scale = scaleFor(type, p)`（按候选类型取因变量尺度，契约 C-18；需求 7.5） |
| `maxResidual` | `max(|r_i|)` |
| `R²` | `1 − SS_res / SS_tot`，`SS_tot = Σ(y_i − ȳ)²`；`SS_tot = 0` 时：全部残差为 0 → `1`，否则 `0` |
| 精确通过 | `maxResidual ≤ ε` → `confidence = 'exact'`，`nrmse` 记为 `0` |
| 接受 | `nrmse ≤ 0.01` → `confidence = 'accepted'` |
| 低可信 | `0.01 < nrmse ≤ 0.05` → `confidence = 'low'`（契约 C-2）；**不弹窗、自动采用，且卡片必须显示「低可信度」徽标** |
| 淘汰 | `nrmse > 0.05` → `skipReason: 'residual-over-threshold'` |

浮点防误判（需求 23「浮点误判」）：所有比较基于归一化后的相对量；`ε = FIT_THRESHOLDS.EPSILON_SCALE × ctx.scale` 随本次求解的因变量尺度缩放，不使用绝对容差。

---

## 6. 难度递推规则（优先级排序）

### 6.1 类型优先级（需求 7.4）

```
常数 > 一次 > 二次 > 三次 > 初等复合 > 反函数 > 隐函数 > 傅里叶 > 多元 > 复变
```

对应 `FIT_TYPE_PRIORITY` 冻结数组，索引越小优先级越高。

### 6.2 同类型内部

参数个数由少到多 → 阶数/项数由少到多 → `nrmse` 由小到大 → `key` 字典序（保证确定性可复现）。

### 6.3 排序算法

其中 `n` = 预处理后的有效点数（`Preprocessed.n`），`ctx` 为 `SolveContext`，`options` 为 `FitOptions`。

```ts
function rankCandidates(candidates, ctx, options): FitOutcome {
  const key = (c) => [
    FIT_TYPE_PRIORITY.indexOf(c.type),
    c.paramCount,
    c.order ?? -1,
    c.terms ?? -1,
    c.nrmse ?? Number.POSITIVE_INFINITY,
    c.key,
  ];

  // 1. 自动采用池：可解 + 冗余自由度充足 + 残差达标
  const pool = candidates.filter(c => c.applicable && !c.redundant &&
                                     (c.confidence === 'exact' || c.confidence === 'accepted'));
  if (pool.length > 0) return { status: 'ok', meta: toMeta(pickMin(pool, key)), candidates };

  // 2. 低可信池（契约 C-2）：不弹窗，自动采用并标记低可信度；冗余候选同样排除（契约 C-1）
  const lowPool = candidates.filter(c => c.applicable && !c.redundant && c.confidence === 'low');
  if (lowPool.length > 0) return { status: 'low', meta: toMeta(pickMin(lowPool, key)), candidates };

  // 3. 失败：保留残差最小者作为「当前最优」供弹窗选项一使用
  const usable = candidates.filter(c => c.applicable && c.nrmse !== null);
  const best = usable.length > 0 ? pickMin(usable, c => [c.nrmse, c.key]) : null;
  return {
    status: 'failed',
    best,
    candidates,
    reason: options.lockType !== null ? 'lock-unsatisfiable' : (n === 0 ? 'empty-points' : 'all-over-threshold'),
  };
}
```

**要点**

- 冗余不足（`redundant = true`）的候选**不进入自动采用池，也不进入低可信池**，但仍保留在 `candidates` 中，可用于「手动指定拟合类型」与失败兜底的「当前最优」（契约 C-1）。
- `redundant` 由 `options.minRedundancy` 决定（缺省 `FIT_THRESHOLDS.REDUNDANCY_MIN = 1`）；传 `0` 时自动采用池不再排除冗余候选（「手动指定拟合类型」路径使用，契约 C-1、C-13）；传更大值则更保守。
- 「当前最优」按 `nrmse` 最小取（需求 7.7 选项一原文「残差最小的候选」），与自动采用池的优先级规则不同，两者不可混用。
- `pickMin` 在 `key` 数组上做字典序比较，返回唯一最小者。

### 6.4 锁定类型（需求 7.8）

`options.lockType !== null` 时只解该类型（傅里叶另受 `fourierTerms` 约束），并**忽略冗余规则**（等价于 `minRedundancy = 0`，契约 C-13）。

**参数校验（进入求解前，契约 C-13）**

| 条件 | 结果 |
|---|---|
| `fourierTerms !== null && lockType !== 'fourier'` | 抛 `AppError(FIT_OPTION_INVALID)`（不静默忽略） |
| `fourierTerms !== null && lockType === 'fourier'` | 只解该 K |
| `lockType !== null` | **强制 `minRedundancy = 0`，优先于调用方传入的 `FitOptions.minRedundancy`**（C-13 是硬规则，不是默认值） |
| `lockType === null` | 用 `options.minRedundancy ?? FIT_THRESHOLDS.REDUNDANCY_MIN` |

冲突判定：

| 触发 | 判定 | 结果 |
|---|---|---|
| 新增点后重拟合 | 该类型 `nrmse > FAIL_NRMSE` | `status: 'failed', reason: 'lock-unsatisfiable'` → 弹窗二选一 |
| 删除点后 | `n < 该类型最低点数` | 同上 |
| 点集不满足可解条件 | `applicable === false`（如反函数 `not-monotonic`） | 同上 |

弹窗选项：① 更改拟合类型并重新拟合全部点（**压栈**）；② 放弃本次改动（**点集回退到改动前，`after === before`，不压栈**，契约 C-19）。

### 6.5 拟合失败处理（需求 7.7）

**写回与入栈总则（契约 C-19）**

1. `status: 'failed'` 期间**不写回 unit、不压栈**；store 暂存 pending `{ before, afterPoints, outcome }`，`applyFitOutcome` 遇 `failed` 原样返回 unit。
2. 用户在弹窗中做出选择后，把「**触发失败的操作 + 选择结果**」**合并成一条 `points` 补丁**压栈（撤销一步回到操作前，重做一步到选择后）。
3. 弹窗期间为模态：遮罩拦截全部画布/面板/快捷键，`FitFailedModal` / `LockConflictModal` **不可 Esc 或点遮罩关闭**。
4. **任何分支下原始点一律保留**（需求 7.7 末段）。

| 选项 | 写回内容 | 是否压栈 |
|---|---|---|
| ① 采用当前最优结果 | 新点集 + `best` 的系数与表达式，`meta.confidence = 'low'`，notes 追加「低可信度」 | **压栈** |
| ② 手动指定拟合类型 | 新点集 + 以 `lockType = 所选类型`、`minRedundancy = 0` 重跑 `fitPoints` 的结果；仍 `failed` 则返回 `unresolved` 重开弹窗 | **压栈** |
| ③ 放弃本次拟合 | **新点集保留** + `fittedExpression = null` + `fitMeta = null`；有 `manualExpression` → `expressionSource = 'manual'`，否则 `'none'` | **压栈**（`before` 旧点旧拟合 → `after` 新点无拟合） |

**③ 与锁定冲突 ② 不可混同**：③ 是拟合失败分支，需求 7.7 规定原始点保留，故 `after` 必须是「新点集 + 无拟合」并压栈；锁定冲突 ② 是 `after === before` 的整笔回退，才不压栈（契约 C-19）。

---

## 7. 特殊曲线渲染规则（需求 7.9）

| 类型 | 绘制方式 | 范围限制 | 卡片标注 |
|---|---|---|---|
| 常数/一次/二次/三次/初等复合 | `y = f(x)` 采样折线 | 视口内 | 无 |
| 傅里叶 | `y = f(x)` 采样折线 | **仅 `[a, b]`** | 局部拟合，仅在 x ∈ [a, b] 内有效 |
| 反函数 | 参数形式 `(g(y), y)` | `y ∈ [yMin, yMax]` | 参数形式（无解析反解时） |
| 隐函数 | marching squares 等值线 `F = 0` | 视口内 | 无 |
| 多元 | `y = y0` 截面上的 `z–x` 曲线 | 数据 x 范围 | 投影维度：y = y0 截面 |
| 复变 | `Re(z)–Re(w)` 投影或参数曲线 | 数据范围 | 投影维度：Re(z)–Re(w) |

---

## 8. 拟合结果结构

### 8.1 `FitMeta` 字段语义（需求 7.6）

| 字段 | 类型 | 说明 |
|---|---|---|
| `type` | `FitType` | 十类之一 |
| `order` | `number \| null` | 多项式阶数 / 隐函数阶数 / 多元阶数；其余为 `null` |
| `terms` | `number \| null` | 傅里叶项数 K；其余为 `null` |
| `template` | `string \| null` | 初等复合模板名；反函数的 g 模板名；其余为 `null` |
| `coefficients` | `readonly Coefficient[]` | 全部系数，命名见 §8.2 |
| `r2` | `number` | 决定系数 |
| `nrmse` | `number` | 归一化 RMSE（精确通过时为 0） |
| `maxResidual` | `number` | 最大残差绝对值 |
| `domain` | `Domain` | 有效定义域；全局类型四项皆 `null` |
| `expression` | `string` | 展示用规范式（6 位有效数字） |
| `notes` | `readonly string[]` | 附加说明（局部拟合、投影维度、低可信度） |
| `confidence` | `FitConfidence` | `exact` / `accepted` / `low` |
| `pointCount` | `number` | 参与拟合的有效点数 |
| `scale` / `epsilon` | `number` | 本次拟合的 `ctx.scale`（= `scaleFor(type, p)`）与 `ctx.epsilon`；`CandidateRecord` 同名字段含义相同（契约 C-18） |

### 8.2 系数命名

| 类型 | 系数名 |
|---|---|
| 常数 | `c` |
| 一次/二次/三次 | `a0`（常数项）、`a1`、`a2`、`a3` |
| 初等复合 | 模板参数名，如 `power` → `a`, `b`；`sin` → `a`, `b`, `c` |
| 反函数 | `g` 的系数名 + `inverse: true` 说明 |
| 隐函数 | `a0, a1, a2, a3, a4, a5`（对应 `1, x, y, x², xy, y²`） |
| 傅里叶 | `a0`，`c1..cK`，`s1..sK` |
| 多元阶 1 | `a, b, c`；阶 2 | `a, b, c, d, e, f` |
| 复变阶 1 | `aRe, aIm, bRe, bIm`；阶 2 | 追加 `cRe, cIm` |

### 8.3 表达式规范式

| 类型 | 规范式 |
|---|---|
| 常数 | `y = 2` |
| 一次 | `y = 2*x + 1` |
| 二次 | `y = 1.5*x^2 - 0.5*x + 0.25` |
| 三次 | `y = 1*x^3 + 0*x^2 - 1*x + 0` |
| 初等复合 | `y = 2.5*e^(0.5*x)` |
| 反函数 | `y = (x - 1)/2` 或 `x = y^2 + y` |
| 隐函数 | `x^2 + y^2 - 1 = 0` |
| 傅里叶 | `y = 0 + 1*cos(1*w*(x - 0)) + 0*sin(1*w*(x - 0))`，`w = 2*pi/(b - a)` |
| 多元 | `z = 1 + 2*x + 3*y` |
| 复变 | `w = (0 + 0i) + (1 + 0i)*z` |

数值展示：6 位有效数字并去除尾随零（与坐标浮窗一致，需求 11.3）。

### 8.4 关键契约：渲染用系数，不用字符串

**拟合曲线渲染必须用 `coefficients` 中的双精度数值直接求值，不得 `parseExpression(fittedExpression)`。** 展示串是 6 位有效数字的截断结果，重新解析会引入截断误差，导致画出的曲线与 `nrmse`/`maxResidual` 指标不一致。

**求值入口统一由 `core/fit/evaluate.ts` 提供（契约 C-16）**：`layerCurves`、`buildContentBoxes` 与黄金样例抽样点对照**一律调这些函数**，不得各自重算。

| 函数 | 用途 |
|---|---|
| `evaluateFit(meta, x)` | 常数/一次/二次/三次/初等复合/傅里叶的 `y` |
| `evaluateInverseX(meta, y)` | 反函数参数形式的 `x = g(y)` |
| `evaluateImplicitF(meta, x, y)` | 隐函数 `F(x, y)` 值 |
| `sampleImplicitContour(meta, view)` | 隐函数视口内 marching squares 等值线 |
| `evaluateMultivariateZ(meta, x, y0)` | 多元 `y = y0` 截面上的 `z` |
| `evaluateComplexProjection(meta, x)` | 复变 `Re(z)–Re(w)` 投影 |

---

## 9. 函数单元与工程文件

### 9.1 `FunctionUnit`（需求 5.4 / 16.5）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | 唯一标识 |
| `color` | `string` | `#RRGGBB` |
| `opacity` | `number` | 0–1 |
| `visible` | `boolean` | |
| `manualExpression` | `string \| null` | 手动键入（`normalized` 形式） |
| `fittedExpression` | `string \| null` | 拟合产生 |
| `expressionSource` | `ExpressionSource` | 当前渲染依据 |
| `points` | `readonly RawPoint[]` | 原始点 |
| `fitLockType` | `FitType \| null` | 锁定拟合类型 |
| `fourierTerms` | `number \| null` | 锁定傅里叶时的 K，1–8 |
| `fitMeta` | `FitMeta \| null` | 拟合结果详情 |
| `createdAt` | `string` | ISO 8601，由调用方传入 |
| `order` | `number` | 图层序号，与数组下标一致 |

**渲染优先级**：`manualExpression` 非空 → 渲染手动；否则 `fittedExpression`；两者皆空 → 仅渲染原始点（需求 5.4）。**两套表达式独立存在，互不覆盖。**

### 9.2 状态机（需求 5.5）

| 当前 | 事件 | 结果 | 副作用 |
|---|---|---|---|
| 未拟合 | 提交表达式 | 仅手动表达式 | 写 `manualExpression`，`expressionSource = manual` |
| 未拟合 | 录入点 | 仅点集 | `needsRefit = true` |
| 仅手动表达式 | 录入点 | 共存 | `needsRefit = true`；`manualExpression` 保留并继续渲染 |
| 仅点集 | 提交表达式 | 共存 | `expressionSource = manual`；`fittedExpression` 保留；**不重新拟合** |
| 共存 | 修改 `manualExpression` | 共存 | **不触发重新拟合**，点集不变 |
| 共存 | 新增/删除点 | 共存 | 重新拟合，仅更新 `fittedExpression` 与 `fitMeta` |
| 任意 | 清空手动表达式 | 回落 | 有 `fittedExpression` → `expressionSource = fitted`；否则回未拟合 |
| 任意 | 清空点集 | 回落 | 有 `manualExpression` → 保留并渲染；否则回未拟合 |
| 任意 | 拟合结果 `failed` | **待决** | **不写回 unit、不压栈**；store 暂存 pending `{ before, afterPoints, outcome }`；弹 `FitFailedModal`（模态，不可 Esc/点遮罩关闭） |
| 待决 | 弹窗三选一 | 见 §6.5 | 把「触发失败的操作 + 选择结果」**合并成一条 `points` 补丁**压栈 |
| 任意 | 锁定类型冲突 | **待决** | **不写回 unit、不压栈**；弹 `LockConflictModal`（模态，不可 Esc/点遮罩关闭） |
| 待决 | 冲突① 更改类型 | 已解决 | 重跑 `fitPoints` 写回，**压栈** |
| 待决 | 冲突② 放弃本次改动 | 操作前状态 | **点集回退，`after === before`，不压栈**（契约 C-19） |

### 9.3 工程文件（需求 16）

```jsonc
{
  "schemaVersion": 1,
  "appVersion": "1.0.0",
  "exportedAt": "2026-12-18T13:45:00.000Z",
  "view": { "xMin": -10, "xMax": 10, "yMin": -10, "yMax": 10, "locked": false, "gridVisible": true },
  "panels": { "leftCollapsed": false, "rightCollapsed": false, "floatingEntryVisible": true },
  "axisStyle": { "axisColor": "#334155", "axisWidth": 1.5, "gridColor": "#e2e8f0", "gridWidth": 1,
                 "gridDash": false, "labelFontSize": 12 },
  "functions": [ /* FunctionUnit[]，顺序即图层顺序 */ ],
  "activeFunctionId": "u1",
  "colorPool": { "assigned": ["#e11d48"], "nextIndex": 1, "customAssigned": [] },
  "historyDepth": 100
}
```

**兼容策略（需求 16.7）**：读取时校验 `schemaVersion`；高于当前支持版本 → `IMPORT_VERSION_TOO_NEW` 拒绝；较低或缺失 → 按迁移表补默认值（每个版本一条纯函数）。

### 9.4 文本 / Markdown 多函数分组规则（契约 C-22）

导入纯文本或 Markdown 时按下列规则切块，**顺序固定，先命中先归属**：

| 序 | 规则 |
|---|---|
| ① | `##` 及以上标题行，或形如 `### 函数 N` 的行 → 开新块 |
| ② | 以 `函数 N` / `[N]` / `#N` 开头的行 → 开新块 |
| ③ | 全文无上述标记时，**每遇一个表达式行即开新块** |
| ④ | 带「手动」标签的表达式行归 `manualExpression`；带「拟合」标签的归 `fittedExpression`；无标签默认归 `manualExpression` |
| ⑤ | 无法归属的行记入 `ParseReport.skipped`，**必须带原始行号** |

表达式行判定：剥离前缀后能通过 `parseExpression` 且非空白。空行、注释行、纯说明文字一律不单独成块。

---

## 10. 颜色池生成算法（需求 8）

`listPalette()` 返回长度 `LIMITS.PALETTE_SIZE = 240` 的 `#RRGGBB` 数组，三段式：

| 段 | 索引 | 数量 | 生成方式 |
|---|---|---|---|
| A 前段 | 0–31 | 32 | 手工精选高饱和高辨识色，按视觉舒适度排序（写死列表） |
| B 中段 | 32–159 | 128 | 色相环等距 32 档（步长 11.25°）× 4 组 (S, L) 组合 |
| C 后段 | 160–239 | 80 | 色相等距 40 档（步长 9°）× 2 组偏低饱和/明度组合 |

**相邻可辨约束**：相邻两色必须满足 `|ΔH| ≥ 15°` 或 `|ΔL| ≥ 0.12`；生成后自检，违反则抛编程错误（构建期即可暴露）。

**分配规则**

| 场景 | 行为 |
|---|---|
| 新建 | 从 `nextIndex` 起顺序找第一个未占用色值，`nextIndex` 前移 |
| 复制 | 同新建（不使用原卡片颜色） |
| 删除 | 色值从 `assigned` 释放 |
| 手动改色 | 色值若在池内则标记该索引已占用；若不在池内则进入 `customAssigned`；后续分配跳过 `assigned ∪ customAssigned` 中精确相等的色值 |
| 池耗尽 | 抛 `AppError(COLOR_POOL_EXHAUSTED)`，不做循环复用 |
| 撤销 / 重做 | 走历史补丁快照整体回退 `assigned` / `nextIndex` / `customAssigned` 三项（契约 C-20）；**不得只回退 `assigned`** |

---

## 11. 数值稳定性约定

| 项 | 约定 |
|---|---|
| 归一化 | 多项式在 `u = (x − cx)/sx` 空间求解（`sx` 是中心化极差，与 `scaleX` 无关）；隐函数对 x、y 同时按 `ctx.scale = max(scaleX, scaleY)` 缩放后再做 SVD |
| 求解器 | 线性最小二乘一律 Householder QR，不用正规方程（避免条件数平方） |
| 秩亏 | QR 检出秩亏 → `skipReason: 'singular'` |
| 容差 | 相对容差（`ε = FIT_THRESHOLDS.EPSILON_SCALE × ctx.scale`），不使用绝对容差 |
| 确定性 | 排序全序、tie-break 到 `key` 字典序；无随机数、无时间依赖 |
| 展示 | 系数存储双精度；表达式与 UI 展示 6 位有效数字 |
| 校验 | debug 抽样点对照使用 `|实得 − 期望| ≤ ε`（数值）与 `===`（离散字段）两类断言，见 CONTRACT §6 |

---

## 12. 内容包围盒规则（契约 C-21）

`BoundingBox { xMin; xMax; yMin; yMax }` 定义在 `core/geometry/viewport.ts`；`computeAutoRange(boxes)` 是**纯函数**（并集 + 10% 留白 + 退化回落），不依赖任何求值能力；`buildContentBoxes(units, view)` 落在 **T5.5**（阶段 5），允许**只读**依赖 `core/expr` 求值与 `core/fit` 系数求值（ARCH §2 显式例外）。

| 单元内容 | 包围盒取法 |
|---|---|
| 原始点 | 点集 x/y 极值；单点或退化（xRange = 0 或 yRange = 0）时该轴不参与并集 |
| 拟合结果有 `domain` | 取 `domain` 区间内 **64 个等距采样点**求值后的 y 极值 |
| 拟合结果无 `domain`（全局类型） | 同上，全局类型 `domain` 四项为 `null` → 视为无限制，取当前视口 x 区间内 64 点 |
| 手动表达式（无拟合） | **只在当前视口 x 区间内采样 64 点，不外推** |
| 傅里叶 | `[a, b] × 64 点采样`（区间外不参与） |
| 隐函数 | 视口内 marching squares 等值线的极值 |
| 多元 / 复变 | 投影截面（`y = y0` 截面 / `Re(z)–Re(w)` 投影）的极值 |

不可见（`visible === false`）的单元不贡献包围盒。
