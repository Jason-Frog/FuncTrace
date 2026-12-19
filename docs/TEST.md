# TEST.md — 测试用例与黄金样例（FuncTrace v1.0）

> 上游：`SPEC.md`（F.x / US-nn）、`API.md`（签名与错误码）、`DATA.md`（算法与阈值）
> 约束：`docs/AI开发通用约束条件.md`（debug 模式、不碰 UI、每个模块必须肉眼可验）
> 用户口径：**底层函数只做抽样点坐标对照；绘图阶段一步步肉眼验图**

---

## 1. 验证总则

### 1.1 两类断言

| 类别 | 适用对象 | 断言方式 |
|---|---|---|
| **离散字段** | 类型、模板名、阶数、项数、参数数、`skipReason`、`applicable`、`redundant`、状态机状态、错误码、点数、栈深度、是否命中 | `===` 精确相等（可整结构 `JSON.stringify(a) === JSON.stringify(b)`） |
| **数值字段** | 系数、抽样点 y 值、`nrmse`、`maxResidual`、`r2`、刻度值 | `|实得 − 期望| ≤ ε`，`ε = FIT_THRESHOLDS.EPSILON_SCALE × ctx.scale`，`ctx.scale = scaleFor(type, p)`（契约 C-18；由用例点集算出，写死在用例里） |

**说明**：数值断言不用 `===`，因为最小二乘/LM 结果随实现细节（QR 分解顺序、LM 阻尼策略）在末位有差异；离散字段一律 `===`，不允许 `≥`、真值判断、`!== undefined` 充当检查项。

### 1.2 debug 脚本规范

- 位置与命名：`debug/debug-<模块名>.ts`，与被验模块同名；运行命令 `npx tsx debug/debug-<模块名>.ts`
- 从被测源码相对路径 `import`，**不复制被测逻辑**
- 用例与期望值全部内置，不接受命令行参数；结束前打印一行 `本模块 debug 模式支持参数：无（用例内置）`
- 首行横幅 `=== debug-<模块名> ===`
- 每条用例打印 `[OK]/[FAIL]` + 用例名 + 输入原值 + 实得/期望对照
- **抽样点对照段**：每条拟合用例打印 3–5 个抽样点 `x → 实得 y（期望 y，差值）`，供肉眼核对
- 异常用例单独成段，同时校验**错误类型**（`AppError` 的 `code`）与**消息子串**
- 末行打印 `全部断言通过` 或 `断言失败 N 条:` + 清单；**不 `process.exit(1)` 中断**
- 脚本只做验证，发现问题只修脚本或单独报告，不绕过被测逻辑

### 1.3 脚本输出骨架

```
=== debug-fit-polynomial ===
手工用例（期望值内置比对）:
  [OK] G-02 一次: 3 点 -> type=linear order=1 params=2 confidence=exact（期望 linear/1/2/exact）
  [OK] G-02 抽样点: x=0.5 -> 2（期望 2，差 0）
  [OK] G-02 抽样点: x=-1 -> -1（期望 -1，差 0）
  [OK] G-02 抽样点: x=10 -> 21（期望 21，差 0）
异常用例（应抛 AppError）:
  [OK] B-06 混合 kind -> AppError[ KIND_MIXED ]: 同一函数内的点必须属于同一数据类型
退化与边界:
  [OK] B-01 单点: 1 点 -> type=constant confidence=exact; linear/quadratic/cubic skip=points-insufficient
随机自洽 500 次:
  往返一致 500/500 通过；去重后点数恒等 500/500 通过
本模块 debug 模式支持参数：无（用例内置）
全部断言通过
```

---

## 2. debug 脚本清单

| 脚本 | 覆盖模块 | 对应功能 | 验证方式 |
|---|---|---|---|
| `debug-appmeta.ts` | `core/appMeta` | 常量冻结 | 打印全部常量值 + 冻结性断言 |
| `debug-viewport.ts` | `core/geometry/viewport` | F.C.1–F.C.9 | 抽样点往返对照 |
| `debug-ticks.ts` | `core/geometry/ticks` | F.C.8 | 步长值 === |
| `debug-sampling.ts` | `core/geometry/sampling` | F.C.1 / 渲染 | 段数与断点位置 |
| `debug-fit-preprocess.ts` | `core/fit/preprocess` | F.T.7 / F.E.3 | 离散字段 + 统计量 |
| `debug-fit-polynomial.ts` | `core/fit/polynomial` | F.E.2 | 黄金样例抽样点 |
| `debug-fit-templates.ts` | `core/fit/templates` | F.E.2 | 黄金样例抽样点 |
| `debug-fit-fourier.ts` | `core/fit/fourier` | F.E.9 | 黄金样例抽样点 |
| `debug-fit-inverse.ts` | `core/fit/inverse` | F.E.11 | 黄金样例抽样点 |
| `debug-fit-implicit.ts` | `core/fit/implicit` | F.E.10 | 系数余弦相似度 + 抽样点代数残差 |
| `debug-fit-multivariate.ts` | `core/fit/multivariate` | F.E.12 | 黄金样例抽样点 |
| `debug-fit-complex.ts` | `core/fit/complex` | F.E.12 | 黄金样例抽样点 |
| `debug-fit-rank.ts` | `core/fit/rank` | F.E.3–F.E.8 | 排序结果 === + 阈值边界 |
| `debug-fit-evaluate.ts` | `core/fit/evaluate` | F.E.6 / 渲染（契约 C-16） | 六函数与 `coefficients` 直接算的差 ≤ ε |
| `debug-geometry-boxes.ts` | `core/geometry/boxes` | F.C.3 / F.C.4（契约 C-21） | 六条取盒规则逐条 === |
| `debug-expr.ts` | `core/expr` | F.R.1 / F.R.2 | 解析结果 + 错误码 |
| `debug-pick.ts` | `core/pick` | F.M.9–F.M.11 | 命中对象 === + 距离 |
| `debug-function-unit.ts` | `core/model/functionUnit` | F.U.12–F.U.14 | 状态机迁移表 === |
| `debug-palette.ts` | `core/color/palette` | F.K.1–F.K.8 | 分配序列 + 相邻约束 |
| `debug-history.ts` | `core/history` | F.H.1–F.H.7 | 栈深度与内容 === |
| `debug-labels.ts` | `core/labels/placement` | F.L.3 | 矩形不相交断言 |
| `debug-io-project.ts` | `core/io/project` | F.X.9 / F.I.2 | 往返逐字段相等 |
| `debug-io-text.ts` | `core/io/text` | F.X.4–F.X.7 / F.I.3 | 导出→识别→重建一致 |
| `debug-io-csv.ts` | `core/io/csv` | F.X.8 / F.I.4 | 三形态识别 |

绘图与交互阶段（`src/render/**`、`src/view/**`）**不写 debug 脚本**，按 §7 肉眼验收清单逐步验证。

---

## 3. 黄金样例（Tier A：结论唯一，断言离散字段 + 抽样点）

约定：点写作 `(x, y)`；`real2` 点默认 `kind='real2'`。每条给出本次求解的 `scale = scaleFor(type, p)`（契约 C-18）与 `ε = FIT_THRESHOLDS.EPSILON_SCALE × scale`。

### G-01 常数

| 项 | 值 |
|---|---|
| 输入点 | `(1,2), (2,2), (3,2)` |
| scale / ε | `scale = scaleY = 2`，`ε = 2e-6` |
| 离散期望 | `type='constant'`，`order=null`，`paramCount=1`，`confidence='exact'`，`redundant=false` |
| 数值期望 | `nrmse=0`，`maxResidual=0`，`c=2` |
| 抽样点 | `x=0 → 2`；`x=-5 → 2`；`x=100 → 2` |

### G-02 一次

| 项 | 值 |
|---|---|
| 输入点 | `(0,1), (1,3), (2,5)` |
| scale / ε | `scale = scaleY = 5`，`ε = 5e-6` |
| 离散期望 | `type='linear'`，`order=1`，`paramCount=2`，`confidence='exact'`，`redundant=false` |
| 数值期望 | `a1=2`，`a0=1`，`nrmse=0`，`r2=1` |
| 抽样点 | `x=-1 → -1`；`x=0.5 → 2`；`x=10 → 21` |
| 附带断言 | 常数候选 `nrmse ≈ 0.4`（被淘汰）；`skipReason='residual-over-threshold'` |

### G-03 二次

| 项 | 值 |
|---|---|
| 输入点 | `(-1,1), (0,0), (1,1), (2,4)` |
| scale / ε | `scale = scaleY = 4`，`ε = 4e-6` |
| 离散期望 | `type='quadratic'`，`order=2`，`paramCount=3`，`confidence='exact'` |
| 数值期望 | `a2=1`，`a1=0`，`a0=0` |
| 抽样点 | `x=-2 → 4`；`x=0.5 → 0.25`；`x=3 → 9` |
| 附带断言 | 一次候选 `nrmse ≈ 0.25` → 淘汰；常数 `nrmse ≈ 0.375` → 淘汰 |

### G-04 三次

| 项 | 值 |
|---|---|
| 输入点 | `(-2,-6), (-1,0), (0,0), (1,0), (2,6)`（即 `y = x³ − x`） |
| scale / ε | `scale = scaleY = 6`，`ε = 6e-6` |
| 离散期望 | `type='cubic'`，`order=3`，`paramCount=4`，`confidence='exact'`，`redundant=false`（多项式恒豁免，契约 C-1）；`notes` 含「点数等于参数数…插值」提示的判定见 B-07f |
| 数值期望 | `a3=1`，`a2=0`，`a1=-1`，`a0=0` |
| 抽样点 | `x=-0.5 → 0.375`；`x=1.5 → 1.875`；`x=3 → 24` |
| 附带断言 | 二次候选 `nrmse ≈ 0.2829` → 淘汰；一次 `nrmse ≈ 0.2829` → 淘汰；常数 `nrmse ≈ 0.6325` → 淘汰 |

### G-05 初等复合（正弦一个周期）

| 项 | 值 |
|---|---|
| 输入点 | `x_k = k·π/6`（`k = 0..12`，共 13 点），`y_k = sin(x_k)` |
| scale / ε | `scale = scaleY = 1`，`ε = 1e-6` |
| 离散期望 | `type='elementary'`，`paramCount=3`，`confidence='exact'`，`redundant=false` |
| 模板 | `template ∈ {'cos','sin'}`——`sin(x) = cos(x − π/2)`，两者等价精确。**断言写「采用者 `template` 与 `pickMin(pool, key)` 的结果 `===` 一致」而非写死 `'cos'`**：落到 `'cos'` 依赖「精确通过时 `nrmse` 记为 `0`」这一实现约定，一旦改为保留真实 `nrmse`，平局结果会变；写死会让用例假失败 |
| 抽样点 | `x=π/2 → 1`；`x=π → 0`（`|实得| ≤ 1e-6`）；`x=3π/2 → -1`；`x=π/4 → 0.7071067811865476` |
| 附带断言 | 三次候选 `nrmse > 0.05` → 淘汰；反函数 `skipReason='not-monotonic'`；傅里叶 K=1 精确但优先级低于初等复合 |

### G-06 傅里叶（双谐波）

| 项 | 值 |
|---|---|
| 输入点 | `x_k = k·π/6`（`k = 0..12`），`y_k = sin(x_k) + 0.5·sin(3·x_k)` |
| scale / ε | `scale = scaleY = 1.5`，`ε = 1.5e-6` |
| 离散期望 | `type='fourier'`，`terms=3`，`paramCount=7`，`confidence='exact'`，`domain={xMin:0, xMax:2π}` |
| notes | 含 `局部拟合，仅在 x ∈ [a, b] 内有效` |
| 抽样点 | `x=π/12 → 0.6123724356957945`；`x=π/4 → 1.0606601717798214`；`x=5π/12 → 0.6123724356957945` |
| 附带断言 | `K=1`、`K=2` 候选 `nrmse > 0.05` → 淘汰；`Kmax = min(8, floor((13−1−1)/2)) = 5`，故 `K=4,5` 也产出候选但 `paramCount` 更大 |

### G-07 反函数（锁定类型用例）

> **重要发现**：在自动模式下，反函数极难胜出——`x = g(y)` 型数据的正向曲线（`y = f(x)`）通常能被一次/二次/三次多项式把 `nrmse` 压到 5% 以内，从而按优先级被低阶类型抢占（低可信）。**反函数的实际使用方式是「锁定拟合类型」。** 本用例用 `lockType='inverse'`。

| 项 | 值 |
|---|---|
| 输入点 | `(0,0), (2,1), (6,2), (12,3), (20,4)`（即 `x = y² + y`） |
| 调用 | `fitPoints(points, { lockType: 'inverse', fourierTerms: null })` |
| scale / ε | **`scale = scaleFor('inverse', p) = scaleX = max(1, max\|x\|) = 20`，`ε = 20e-6`**（契约 C-18：反函数内部求解的因变量是 x，**不是** `max\|y\| = 4`） |
| 离散期望 | `status='ok'`，`type='inverse'`，`order=2`，`paramCount=3`，`confidence='exact'`，`domain.yMin=0`，`domain.yMax=4` |
| 附带断言 | 内部复用 `solvePolynomial` 时 `ctx.scale === 20`；若实现误取 `scaleY = 4`，`nrmse` 与 `epsilon` 会差 5 倍，用例必 FAIL |
| 抽样点 | `y=0.5 → x=0.75`；`y=2.5 → x=8.75`；`y=3.5 → x=15.75` |
| 附带断言 | 单调性检查通过（`g'(y) = 2y + 1 > 0`）；自动模式下的对照用例见 B-07b |

### G-08 隐函数（单位圆）

| 项 | 值 |
|---|---|
| 输入点 | 8 点：`(1,0), (√½,√½), (0,1), (−√½,√½), (−1,0), (−√½,−√½), (0,−1), (√½,−√½)`，`√½ = 0.7071067811865476` |
| scale / ε | `scale = scaleFor('implicit', p) = max(scaleX, scaleY) = 1`，`ε = 1e-6` |
| 离散期望 | `type='implicit'`，`order=2`，`paramCount=5`，`confidence='exact'`，`redundant=false`（`n=8 ≥ 6`） |
| 数值期望 | 系数向量与 `a_true = (−1, 0, 0, 1, 0, 1)`（对应 `1, x, y, x², xy, y²`）的 `|cos| > 0.999`（SVD 解的符号与尺度不唯一，故用余弦相似度而非逐项相等） |
| 抽样点 | `(0.6, 0.8)` 处 `|F| / ‖∇F‖ ≤ 1e-6`；`(0.6, −0.8)` 处同；`(0, 0)` 处 `|F| / ‖∇F‖ ≈ 0.5`（远离曲线） |
| 等值线抽样 | marching squares 输出线段到 `(1,0)`、`(0,1)` 的距离 ≤ 0.02 |
| 附带断言 | 反函数 `skipReason='not-monotonic'`；一次/二次/三次 `nrmse > 0.05` → 淘汰 |

### G-09 多元（`real3`）

| 项 | 值 |
|---|---|
| 输入点 | `(0,0,1), (1,0,3), (0,1,4), (1,1,6), (2,0,5), (0,2,7), (2,1,8), (1,2,9)`（即 `z = 1 + 2x + 3y`），全部 `kind='real3'` |
| scale / ε | **`scale = scaleFor('multivariate', p) = scaleZ = max(1, max\|z\|) = 9`，`ε = 9e-6`**（契约 C-18） |
| 离散期望 | `type='multivariate'`，`order=1`，`paramCount=3`，`confidence='exact'` |
| 抽样点 | `(x=3, y=1) → z=10`；`(x=0.5, y=0.5) → z=3.5` |
| notes | 含 `投影维度：y = 1 截面`（`y0` = 点集 y 的中位数 = 1） |
| 附带断言 | 二维候选全部 `skipReason='no-third-dimension'`；多元阶 2 候选 `paramCount=6` 且 `redundant=false`（`n=8 ≥ 7`），但 `paramCount` 更大故阶 1 胜出 |

### G-10 复变（`complex`）

| 项 | 值 |
|---|---|
| 输入点 | `z = 1+0i, 0+1i, 1+1i, 2+0i, 0+2i`，`w = z`（5 点），全部 `kind='complex'` |
| scale / ε | **`scale = scaleFor('complex', p) = scaleW = max(1, max(\|wRe\|, \|wIm\|)) = 2`，`ε = 2e-6`**（契约 C-18；**不是** `max\|y\| = 2` 的巧合——`y` 是 `z` 的虚部，与因变量 `w` 无关，此处数值相同纯属巧合） |
| 离散期望 | `type='complex'`，`order=1`，`paramCount=4`，`confidence='exact'` |
| 数值期望 | `aRe=0`，`aIm=0`，`bRe=1`，`bIm=0` |
| 抽样点 | `z = 3+1i → w = 3+1i`；`z = −1+2i → w = −1+2i` |
| 附带断言 | 二维候选全部 `skipReason='not-complex'`；复变阶 2 候选 `paramCount=6`、`n=5 < 7` → `redundant=true` → 不进自动采用池 |

---

## 4. 边界与退化用例（Tier B：断言结构不变量）

| 编号 | 输入 | 期望 |
|---|---|---|
| B-01 | 单点 `(3,7)` | `status='ok'`，`type='constant'`，`c=7`，`confidence='exact'`；一次/二次/三次/初等复合/反函数/隐函数/傅里叶/多元/复变 全部 `applicable=false`、`skipReason='points-insufficient'` |
| B-02 | 两点 x 相同 `(1,2),(1,3)` | `status='failed'`，`reason='all-over-threshold'`；一次 `skipReason='x-range-zero'`；`best.type='constant'`，`best.nrmse ≈ 0.166667` |
| B-02b | 三点 y 全相同 `(1,2),(2,2),(3,2)`（契约 C-3） | 反函数候选 `skipReason === 'y-range-zero'`；一次/二次/三次 `applicable === true`（`xRange > 0`）；自动采用者为常数 |
| B-02c | 各类型尺度（契约 C-18）：同一 `real3` 点集 `(0,0,1),(1,0,3),(0,1,4),(1,1,6)` 与同一 `complex` 点集 `z=1+0i,0+1i,1+1i,2+0i`，`w=z` | `preprocess` 产出 `scaleX === max(1, max\|x\|)`、`scaleY === max(1, max\|y\|)`、`scaleZ === max(1, max\|z\|)`（非 `real3` 时 `=== 1`）、`scaleW === max(1, max(\|wRe\|, \|wIm\|))`（非 `complex` 时 `=== 1`）；`scaleFor` 逐类型映射：constant/linear/quadratic/cubic/elementary/fourier → `scaleY`；inverse → `scaleX`；implicit → `max(scaleX, scaleY)`；multivariate → `scaleZ`；complex → `scaleW`；**`Preprocessed` 上不存在 `scale` / `epsilon` 单值字段**（`('scale' in p) === false`）；`sx === max\|x − cx\|` 与 `scaleX` 互不影响 |
| B-03 | 含重复点 `(1,2),(1,2),(2,4)` | `preprocess.duplicates` 长度为 1；去重后 `n=2`；一次候选 `confidence='exact'` 且 **`redundant === false`（多项式豁免，契约 C-1）** → 进自动采用池；**`status='ok'`，`meta.type='linear'`**，`meta.notes` 含「点数等于参数数，结果为插值，外推不可靠」；常数候选 `nrmse ≈ 0.25` → 淘汰 |
| B-04 | 空数组 `[]` | `status='failed'`，`reason='empty-points'`，`candidates` 含十条 `applicable=false` 记录 |
| B-05 | 含非有限值 `(1,2),(2,NaN),(3,6)` | `dropped` 长度 1、`n=2`；不抛错 |
| B-06 | 混合 kind（`real2` + `real3`） | 抛 `AppError`，`code='KIND_MIXED'`，消息含「同一函数内的点必须属于同一数据类型」 |
| B-07a | 插值陷阱（契约 C-1）：`y = e^{2x}` 四点 `(0,1),(1,7.389056099),(2,54.59815003),(3,403.4287935)`，`scale = scaleY = 403.4287935` | ① 二次候选 `nrmse ≈ 0.0723`（**> 5% → 淘汰**）；② 三次候选 `paramCount === 4`、`n === 4`、`redundant === false`（多项式豁免）、`confidence === 'exact'`（插值，残差 0）；③ **断言「采用者 `type === pickMin(pool, key).type`」并打印完整候选表供肉眼核对，不写死类型**（同池内 `exp` 模板亦精确，胜者由优先级决定）；④ `candidates` 保留全部十条记录 |
| B-07b | 同 B-07a 点集，自动模式 | 打印全部候选的 `type / paramCount / nrmse / confidence / redundant` 供肉眼核对；断言「自动采用者 `redundant === false`」且「`meta.confidence ∈ {'exact','accepted'}`」 |
| B-07c | 动态调整（契约 C-1）：反函数 3 点 `(0,0),(2,1),(6,2)`（`x = y² + y`），自动模式 | 反函数候选 `paramCount === 3`、`n === 3`：默认 `minRedundancy` 下 **`redundant === true`**；传 `minRedundancy = 0` → **`redundant === false`**；两种参数下该候选的 `coefficients` / `nrmse` / `domain` **逐项 `===` 不变**。**不断言 `status` / `meta` 的变化**（自动模式下正向 quadratic 仍会胜出）；**不用 3 点 sin**（LM 不收敛时数值不唯一） |
| B-07d | 非法 `minRedundancy`（`-1`、`1.5`、`NaN`） | 抛 `AppError`，`code='FIT_OPTION_INVALID'`，消息含「拟合参数非法」；不产生任何候选记录 |
| B-07e | 多项式豁免（契约 C-1）：三组点集——2 点 `(0,1),(1,3)` / 3 点 `(0,0),(1,1),(2,4)` / 4 点 `(0,0),(1,1),(2,8),(3,27)` | 对应一次/二次/三次候选 `redundant === false`（**恒豁免，与 `minRedundancy` 无关**，分别传 0/1/3 三档结果相同）；三组均 `status === 'ok'` 且 `meta.type` 为对应类型 |
| B-07f | 插值 notes（契约 C-1）：`n === paramCount` 的候选 | `notes` 含「点数等于参数数，结果为插值，外推不可靠」；**多项式亦追加**（如 B-03 的 2 点一次），但不影响 `redundant` |
| B-07g | 冗余候选不进低可信池（契约 C-1）：手工构造候选列表交 `rankCandidates` | 仅一条 `applicable=true, confidence='low', redundant=true` 的 `elementary` 候选 → **`status === 'failed'`**（不是 `'low'`）；把同一条 `redundant` 改为 `false` → `status === 'low'` |
| B-08 | 阈值边界：构造 `nrmse ≈ 0.01` 附近点集 | 断言自洽：`(nrmse ≤ 0.01) ⇔ (confidence ∈ {'exact','accepted'})`；`(0.01 < nrmse ≤ 0.05) ⇔ (confidence === 'low')` |
| B-09 | 点数不足逐类：`n=1,2,3,4` 四组 | 逐组断言对应类型的 `skipReason='points-insufficient'`（一次需 2、二次需 3、三次需 4、隐函数需 4、傅里叶需 5、初等复合需 3、反函数需 3） |
| B-10 | 傅里叶 K 上限：**写死 `n = 5`** | 只产出 `K=1` 一条候选（`Kmax = min(8, floor((5−1−1)/2)) = 1`，契约 C-4） |
| B-11 | 锁定类型不可解：`lockType='inverse'` + 非单调点集 | `status='failed'`，`reason='lock-unsatisfiable'`，`best=null`，该候选 `skipReason='not-monotonic'` |
| B-11b | 锁定类型忽略冗余（契约 C-13）：`lockType='cubic'` + 恰好 4 个点 | `status='ok'`，`type='cubic'`，`redundant === false`（等价 `minRedundancy = 0`），**不触发锁定冲突** |
| B-11c | 锁定强制值优先于调用方（契约 C-13）：`lockType='cubic'`、`minRedundancy = 3`、恰好 4 个点 | `redundant === false`（调用方传的 `3` 被**忽略**，硬规则优先）；`status === 'ok'` |
| B-12 | 锁定傅里叶项数：`lockType='fourier'`, `fourierTerms=2`，**点集写死 `n = 5`** | 只产出 `K=2` 一条候选；`paramCount === 5`；`redundant === false`（锁定强制 `minRedundancy = 0`，`n=5 ≥ 2K+1 = 5`，契约 C-4 + C-13） |
| B-12b | `fourierTerms` 与 `lockType` 冲突（契约 C-13）：`lockType='linear'`, `fourierTerms=2` | 抛 `AppError`，`code='FIT_OPTION_INVALID'`，消息含「拟合参数非法」；**不静默忽略**，不产生任何候选记录 |
| B-13 | 全零 y：`(-1,0),(0,0),(1,0)` | `scaleY = max(1, 0) = 1`；常数 `confidence='exact'`；`SS_tot = 0` → `r2 = 1` |
| B-14 | 极大尺度：`y ≈ 1e9` | `scaleY = 1e9`，`ε = 1e3`；断言相对容差生效（绝对误差允许 1e3），不误判 |

---

## 5. 各模块用例

### 5.1 状态机（`debug-function-unit.ts`，需求 5.5）

| 编号 | 起始 | 事件 | 期望结果 |
|---|---|---|---|
| S-01 | 未拟合 | `submitExpression('y = x + 1')` | 仅手动表达式；`expressionSource='manual'`；`needsRefit=false` |
| S-02 | 未拟合 | `addPoint` | 仅点集；`needsRefit=true`；`expressionSource='none'` |
| S-03 | 仅手动表达式 | `addPoint` | 共存；`manualExpression` 保留；`needsRefit=true` |
| S-04 | 仅点集 | `submitExpression` | 共存；`fittedExpression` 保留；`expressionSource='manual'`；**`needsRefit=false`** |
| S-05 | 共存 | `submitExpression`（改写） | 共存；`needsRefit=false`；点集逐项 `===` 不变 |
| S-06 | 共存 | `addPoint` / `removePoints` | 共存；`needsRefit=true`；`manualExpression` 不变 |
| S-07 | 共存 | `clearExpression` | 回落；有 `fittedExpression` → `expressionSource='fitted'` |
| S-08 | 共存 | `clearPoints` | 回落；有 `manualExpression` → 保留并渲染 |
| S-09 | 仅手动表达式 | `clearExpression` | 回未拟合 |
| S-10 | 仅点集 | `clearPoints` | 回未拟合 |
| S-11 | 任意 | `applyFitOutcome(status='failed')` | **原样返回入参 unit**：`points` / `fittedExpression` / `fitMeta` / `expressionSource` 逐字段不变；store 暂存 `pending = { before, afterPoints, outcome }`；**不压栈**（契约 C-19） |
| S-12 | 任意 | 重复点 `addPoint` | 点集长度不变；返回重复标记 |
| S-13 | 待决（failed） | `resolveFitFailed(pending, 'best')` | `{ kind:'resolved' }`；新点集写入；`fittedExpression` = `best` 的表达式；`meta.confidence === 'low'`；`notes` 含「低可信度」；返回**一条** `points` 补丁（`before` 旧点旧拟合 → `after` 新点新拟合）；压栈后 `undoDepth()` 恰好 +1 |
| S-14 | 待决（failed） | `resolveFitFailed(pending, { lockType: 'quadratic' })` | `{ kind:'resolved' }`；以 `lockType='quadratic'`、`minRedundancy = 0` 重跑；新点集写入；压**一条**补丁。若重跑仍 failed → `{ kind:'unresolved', outcome }`，unit 不变、不压栈 |
| S-15 | 待决（failed） | `resolveFitFailed(pending, 'abandon')` | `{ kind:'resolved' }`；**新点集保留**（`points.length === afterPoints.length`）；`fittedExpression === null`；`fitMeta === null`；有 `manualExpression` → `expressionSource === 'manual'`，否则 `'none'`；**压栈**（`before` 旧点旧拟合 → `after` 新点无拟合），撤销一步回到操作前 |
| S-16 | 待决（锁定冲突） | `resolveLockConflict(pending, 'abandon')` | `{ kind:'resolved' }`；**`after` 与 `before` 逐字段相等**（点集回退到改动前）；**不压栈**（`undoDepth()` 不变） |
| S-17 | 待决（锁定冲突） | `resolveLockConflict(pending, 'change-type')` | `{ kind:'resolved' }`；重跑 `fitPoints` 写回；**压栈**（`undoDepth()` +1） |

**S-15 与 S-16 不可混同（契约 C-19）**：S-15「放弃本次拟合」保留新点并压栈（需求 7.7 末段「原始点一律保留」）；S-16「放弃本次改动」整笔回退、`after === before`、不压栈。

### 5.2 颜色池（`debug-palette.ts`，需求 8）

| 编号 | 期望 |
|---|---|
| PAL-01 | `listPalette().length === 240`；前 32 色互不相同 |
| PAL-02 | 相邻两色满足 `|ΔH| ≥ 15°` 或 `|ΔL| ≥ 0.12`（全部 239 对） |
| PAL-03 | 连续 `acquireColor` 5 次，5 色互不相同且按池索引递增 |
| PAL-04 | `releaseColor` 后再次 `acquireColor` 可取回该色 |
| PAL-05 | `markCustomColor('#ff0000')` 后，后续 `acquireColor` 不返回 `#ff0000` |
| PAL-06 | 池耗尽时抛 `AppError`，`code='COLOR_POOL_EXHAUSTED'` |
| PAL-07 | 手动改色为池外色值时，进入 `customAssigned`，`nextIndex` 不受影响 |

### 5.3 历史栈（`debug-history.ts`，需求 12）

| 编号 | 期望 |
|---|---|
| HIS-01 | `push` 101 次后 `undoDepth() === 100`；最旧一条被丢弃 |
| HIS-02 | 撤销 3 步后 `push` 新补丁 → `redoDepth() === 0` |
| HIS-03 | `undo` → `redo` 往返后状态与初始逐字段相等 |
| HIS-04 | 连续 `undo` 至空返回 `null`，`canUndo() === false` |
| HIS-05 | 补丁中未变化的 `points` 数组引用 `===` 相同（结构共享） |
| HIS-06 | `createHistory()` 默认深度 `=== LIMITS.HISTORY_DEPTH`（100） |
| HIS-07 | `points` 补丁原子性（契约 C-20）：压一条 `points` 补丁（`before`/`after` 各含 `points` + `fittedExpression` + `fitMeta` + `expressionSource`），`undo()` 后断言四项**全部回到 `before`** 且**未调用 `fitPoints`**（用 spy / 计数器断言重算次数 `=== 0`） |
| HIS-08 | `unitFields` 补丁只含变化字段（契约 C-20）：同时改 `color` 与 `opacity` 压一条补丁 | `patch.before` / `patch.after` 的键集合 `=== ['color','opacity']`（不含未变化字段）；手动改色补丁的 `colorPool !== null`；只改 `opacity` 的补丁 `colorPool === null` |
| HIS-09 | `unitList` 补丁携带颜色池（契约 C-20）：新建函数压一条 `unitList` 补丁，`undo()` | `patch.before.colorPool` 与 `patch.after.colorPool` 均存在；撤销后 `colorPool.assigned`、`colorPool.nextIndex`、`colorPool.customAssigned` **三项全部回到 `before` 值**（不得只回退 `assigned`）；撤销后再次新建，取到的颜色与首次新建**相同**（不重复分配、不跳号） |

### 5.4 视口（`debug-viewport.ts`，需求 3.5 / 9）

| 编号 | 期望 |
|---|---|
| VP-01 | `screenToWorld(worldToScreen(x,y))` 往返差 ≤ 1e-9（500 组随机点） |
| VP-02 | `resizeViewport` 后横纵单位像素长度比 `=== 1`（等比）；`scale` 由短边决定 |
| VP-03 | `zoomAt(vp, sx, sy, 2)` 后 `(sx,sy)` 对应的数学坐标变化 ≤ 1e-9（锚点不动） |
| VP-04 | `computeAutoRange([box])` 结果 = 包围盒向外扩展 10% |
| VP-05 | `computeAutoRange([])` → `x ∈ [−10,10]`、`y ∈ [−10,10]` |
| VP-06 | `fitRangeToCanvas` 在宽高比不匹配时扩展短边方向，输入矩形完全可见（契约 C-6） |
| VP-07 | `createViewport` 传入 `width=0` → 抛 `AppError`，`code='RANGE_INVALID'` |
| VP-08 | `panBy(100, 0)` 后 `screenToWorld` 差值 = `100 / scale` |

### 5.5 刻度（`debug-ticks.ts`）

| 编号 | 期望 |
|---|---|
| TK-01 | `niceStep(20, 10) === 2`；`niceStep(0.037, 5) === 0.005`；`niceStep(4800, 8) === 500` |
| TK-02 | 任意 span 的 `niceStep` 结果属于 `{1,2,5} × 10^k` |
| TK-03 | `generateTicks` 的主刻度全部落在视口范围内；次刻度数 = 主刻度数 × `minorPerMajor` |

### 5.6 采样（`debug-sampling.ts`）

| 编号 | 期望 |
|---|---|
| SM-01 | `f(x) = 1/x` 在 `x = 0` 处断开，输出段数 ≥ 2，且无跨越 0 的线段 |
| SM-02 | `f(x) = NaN` 的区间整段不产出线段 |
| SM-03 | 输出线段总数 ≤ `maxSegments` |
| SM-04 | 视口外区间不产出线段（裁剪生效） |
| SM-05 | 间断判据（契约 C-23）：① `f(x) = x` 但在 `x = 0` 返回 `1000` → `m = max(median(有限 \|Δy\|), 1e-12)`，该处 `\|Δy\| > 4m` → **必须断开**，两侧各成一段；② `f(x) = 0`（全平，`Δy` 恒 0，`m = 1e-12`）→ **不产生任何断点**（防 `m = 0` 导致全断或除零）；③ 返回 `NaN` / `±Infinity` 处**必断**，与 `jumpFactor` 无关 |

### 5.7 表达式（`debug-expr.ts`）

| 编号 | 输入 | 期望 |
|---|---|---|
| EX-01 | `'y = x^2 + 1'` | `normalized === 'x^2 + 1'`，`variables` 长度 1 |
| EX-02 | `'f(x) = sin(2*x)'` | `normalized === 'sin(2*x)'` |
| EX-03 | `'y = x^2 + foo(x)'` | 抛 `AppError`，`code='EXPR_UNKNOWN_SYMBOL'`，`detail.symbol === 'foo'` |
| EX-04 | `'y = (x + 1'` | 抛 `AppError`，`code='EXPR_SYNTAX'` |
| EX-05 | `'y = ln(x)'` 在 `x = -1` 求值 | 返回 `NaN`，**不抛错** |
| EX-06 | `'z = x + y'` 且 `allowedVariables = ['x']` | 抛 `EXPR_UNKNOWN_SYMBOL`（`y` 不在白名单） |
| EX-07 | `'y = 2x'` | 隐式乘法成立，`normalized === '2x'` |
| EX-08 | `normalized` 只 trim 不规范化（契约 C-23） | `'Y =  2X + 1 '` → `normalized === '2X + 1'`（**大小写原样保留、不补乘号、不重排项序**）；`'y=2*x+1'` → `normalized === '2*x+1'`；`'f(x) = x'` → `normalized === 'x'`；`'w = z^2'` → `normalized === 'z^2'`；`source` 字段保留用户原始输入（含前缀与空白） |

### 5.8 拾取（`debug-pick.ts`，需求 11.1）

| 编号 | 期望 |
|---|---|
| PK-01 | 距离曲线 8 像素 → `hit=true`；9 像素 → `hit=false` |
| PK-02 | 两条曲线重叠，3 像素 vs 5 像素 → 取 3 像素那条 |
| PK-03 | 等距（均为 4 像素）→ 取 `layerOrder` 更大者 |
| PK-04 | 空白 → `hit=false`，返回数学坐标 |
| PK-05 | `hit=true` 时返回 `unitId` 与该函数当前渲染表达式 |

### 5.9 导入导出（`debug-io-*.ts`）

| 编号 | 期望 |
|---|---|
| IO-01 | `.ftrc` 往返：`serializeProject → parseProject` 后逐字段 `===`（含 `view`、`panels`、`axisStyle`、`colorPool`、`functions` 顺序） |
| IO-02 | 文本简略版/详细版 → `parseTextUnits` 重建的函数数量、颜色、表达式、点数与原工程一致 |
| IO-03 | Markdown → `parseTextUnits` 重建一致（系数与点集表格可识别） |
| IO-04 | CSV 三形态：仅 x/y 两列 → 单函数；含函数序号列 → 按列分组；含三列数值 → `kind='real3'` |
| IO-05 | `schemaVersion: 2` → `{ ok: false, code: 'IMPORT_VERSION_TOO_NEW' }` |
| IO-06 | 缺 `panels` 字段 → 迁移补默认值，导入成功 |
| IO-07 | 非法 JSON → `{ ok: false, code: 'IMPORT_CORRUPT' }` |
| IO-08 | 201 个函数 → `{ ok: false, code: 'FUNC_LIMIT' }` |
| IO-09 | 部分行无法解析 → `report.skippedItems > 0` 且 `report.skipped` 逐条含行号与原因 |
| IO-10 | 隐藏函数默认纳入导出且标明可见状态 |
| IO-11 | 分组规则①（契约 C-22）：文本含 `## 函数 A` / `## 函数 B` 两级标题，各带一行表达式 | 解析出 2 个函数块，块内表达式分别归属正确 |
| IO-12 | 分组规则②：无 `##`，改用 `函数 1` / `[2]` / `#3` 三种序号行开头 | 解析出 3 个函数块（三种写法等价） |
| IO-13 | 分组规则③：全文无任何标记，仅 3 行表达式 | **每遇一个表达式行即开新块** → 解析出 3 个函数块（不是 1 个） |
| IO-14 | 分组规则④：同块内「手动 `y = x+1`」「拟合 `y = 2*x+1`」两行 | 分别归入 `manualExpression` 与 `fittedExpression`；无标签行默认归 `manualExpression` |
| IO-15 | 分组规则⑤：混入无法归属的行（纯说明文字、残缺表达式） | 这些行**不单独成块**；`report.skipped` 逐条含**原始行号**与原因，`report.skippedItems === report.skipped.length` |

---

## 6. 随机自洽段

| 脚本 | 随机段 | 不变量（精确断言） |
|---|---|---|
| `debug-viewport.ts` | 500 组随机点 | `screenToWorld(worldToScreen(p)) === p`（差 ≤ 1e-9） |
| `debug-fit-preprocess.ts` | 500 组随机点集 | 去重后点数 `=== 原点数 − 重复数`；排序后 `x` 非降序；`scaleX === max(1, max\|x\|)`、`scaleY === max(1, max\|y\|)`；`sx === max\|x − cx\|`；**`('scale' in p) === false`** |
| `debug-fit-evaluate.ts` | 500 组随机 `FitMeta` | 六函数返回值与「直接用 `coefficients` 手算」的差 ≤ ε；`evaluateFit` 与 `parseExpression(meta.expression)` 的差 **> ε**（证明截断误差存在，渲染必须走系数） |
| `debug-fit-polynomial.ts` | 500 组随机多项式点集 | 由已知系数生成点集 → 拟合回原系数（差 ≤ ε）；`nrmse ≤ 0.01` |
| `debug-fit-rank.ts` | 500 组随机候选列表 | `pickMin` 返回者 `key` 数组逐项 `≤` 其余全部；结果唯一 |
| `debug-palette.ts` | 240 次分配 | 分配色值两两不同；`assigned` 长度 `===` 分配次数 |
| `debug-history.ts` | 500 组随机操作序列 | 全部撤销后状态 `===` 初始状态；全部重做后 `===` 末状态 |

随机段必须打印 `N/M 通过` 计数与一个样例输入供肉眼目测。

---

## 7. 图像肉眼验收清单（绘图与交互阶段）

每项写明「操作 → 预期看到」。用户逐项确认，不以「没报错」代替。

### 阶段 1 绘图内核

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-1.1 | 打开应用 | 坐标轴与网格居中，x/y 单位长度相等（画一个 `x²+y²=1` 的圆看起来是正圆） |
| V-1.2 | 滚轮放大 20 次 | 刻度步长依次出现 1→2→5→1→2→5 的 ×10^k 跳变，网格始终整齐 |
| V-1.3 | 以某点为锚点滚轮缩放 | 鼠标所指的那一点在屏幕上原地不动 |
| V-1.4 | 拖拽平移 | 曲线与标注同步移动，无残影 |
| V-1.5 | 收起左侧面板 | 画布占满全宽，曲线**不变形**（圆仍为正圆），浮动入口出现 |
| V-1.6 | 展开左侧面板 | 画布缩回，圆仍为正圆 |
| V-1.7 | 收起右侧面板 | 画布宽度不变，右缘出现可点击触发区；点击后工具栏滑出 |
| V-1.8 | 2x 屏 | 线条与文字清晰不糊 |
| V-1.9 | 手动输入范围后 | 立即进入视图锁定；此后加远处一点，范围不变；解锁后范围包含该点 |

### 阶段 3 表达式

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-3.1 | 提交 `y = x^2 + 1` | 抛物线正确，标注贴在曲线旁，带「手动」标签 |
| V-3.2 | 提交 `y = 1/x` | `x=0` 处曲线断开，不画竖直线 |
| V-3.3 | 提交 `y = tan(x)` | 奇点处断开 |
| V-3.4 | 提交 `y = ln(x)` | 仅 `x>0` 有曲线，`x≤0` 无曲线 |
| V-3.5 | 两条贴近的曲线 | 两个标注不互相压盖（自动避让生效） |
| V-3.6 | 平移/缩放 | 标注跟随曲线移动；字号 clamp 在 `[RENDER.LABEL_FONT_MIN, RENDER.LABEL_FONT_MAX]`（10–14）内，**全画布所有标注字号相同**（契约 C-23） |
| V-3.7 | 提交 `y = x + foo(x)` | 卡片标红 + 行内提示，页面不崩溃 |

### 阶段 4 打点与模式隔离

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-4.1 | 打点模式落 3 个共线点 | 3 个实心圆点（直径 8、白描边）立即出现，曲线同步出现，卡片显示指标 |
| V-4.2 | 切到浏览模式后单击画布 | **不产生任何点**，弹出坐标浮窗 |
| V-4.3 | 浏览模式单击曲线 | 曲线加粗 + 光晕，其余曲线变淡；浮窗显示坐标、所属函数、渲染表达式 |
| V-4.4 | 单击空白 / 按 Esc | 选中态取消 |
| V-4.5 | 悬停原始点 | 点放大并显示坐标；选中时外扩环形高亮 |
| V-4.6 | 橡皮擦拖过若干点 | 拖动中命中的点显示预览态，松开后删除，可撤销 |
| V-4.7 | 框选工具拖矩形 | 显示命中数量，确认后框内点删除，可撤销 |
| V-4.8 | 触摸双指捏合 | 缩放生效，单指落点不重复触发 |

### 阶段 5 函数单元与卡片

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-5.1 | 连续新建 5 个函数 | 5 张卡片，颜色互不相同且按调色池顺序 |
| V-5.2 | 复制一张卡片 | 副本颜色不同于原件，点集/表达式/透明度/锁定/显隐完全一致 |
| V-5.3 | 隐藏某函数 | 曲线、原始点、标注全部消失；自适应范围不再考虑它 |
| V-5.4 | 拖拽卡片换序 | 上方卡片曲线渲染在上层 |
| V-5.5 | 共存状态卡片 | 两个表达式各带「手动」「拟合」标签，各有一个「以拟合结果填充」按钮 |
| V-5.6 | 新建到 200 条 | 新建与复制入口均提示「已达 200 个函数上限」 |
| V-5.7 | 拟合失败 | 弹窗三选一（**模态：按 Esc 与点遮罩均不关闭**，契约 C-19）；选「放弃」后**点保留**、无曲线、卡片「仅点集」；此时 Ctrl+Z 一步回到落点前（补丁合并为一条） |
| V-5.8 | 构造 1% < nRMSE ≤ 5% 的点集（契约 C-2） | 不弹窗、曲线自动出现，卡片拟合表达式旁显示「低可信度」徽标，指标区 nRMSE 标色 |
| V-5.9 | 锁定类型后落一个不满足条件的点 | 弹出锁定冲突二选一（**模态不可取消**）；选「放弃本次改动」后点集回退到改动前，**撤销栈深度不变**（未压栈）；选「更改拟合类型」后可撤销 |

### 阶段 6 历史与擦除

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-6.1 | 做 5 个操作后 Ctrl+Z ×5 | 逐步回退到初始状态 |
| V-6.2 | 撤销 3 步后新增一个点 | 重做按钮变灰（重做栈已清空） |
| V-6.3 | 平移、缩放、切换网格、收起面板 | 撤销按钮不响应（不入栈） |
| V-6.4 | 三种删点方式各删一次后撤销 | 三次删除均恢复 |

### 阶段 7 导入导出

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-7.1 | 导出 PNG（透明、2x、不含网格） | 图片仅含绘图区，尺寸为可视区域 2 倍，背景透明 |
| V-7.2 | 导出文本详细版 | 十三字段齐全 |
| V-7.3 | 复制 Markdown | 剪贴板内容含表格，提示成功 |
| V-7.4 | 导出 CSV | 列头正确；无点函数输出一行、坐标列为空 |
| V-7.5 | 导出 `.ftrc` 后再导入 | 函数、点、拟合结果、视图、面板、颜色分配完全一致 |
| V-7.6 | 拖拽 `.md` 文件到画布 | 弹出预览（函数数量、每张卡片表达式与点数）；取消后工程无任何改动 |
| V-7.7 | 导入后 Ctrl+Z | 一次撤销回到导入前完整状态 |
| V-7.8 | 打印视图 | 仅绘图区与函数清单，A4 横向，无界面控件 |

### 阶段 8 面板、快捷键与样式

| 编号 | 操作 | 预期看到 |
|---|---|---|
| V-8.1 | 九个快捷键逐一触发：`Ctrl+Z` 撤销 / `Ctrl+Shift+Z` 重做 / **`N` 新建函数** / `Delete` 删除 / `Tab` 切换模式 / `G` 网格 / `Esc` 关闭可取消类弹窗或取消选中 / `Ctrl+E` 导出 / `Ctrl+O` 导入 | 九项全部生效（**新建函数为单键 `N`，非 Ctrl+N**，契约 C-24） |
| V-8.2 | 表达式输入框聚焦时按 `G` / `Delete` / **`N`** | 网格不切换、点不删除、**不新建函数** |
| V-8.3 | 拟合失败弹窗打开时按 `Esc`、点遮罩、点画布、按 `Tab`/`G`/`N` | **全部无响应**，弹窗保持打开（模态，契约 C-19） |
| V-8.4 | 系统切到暗色 / 在工具栏手动切换亮暗 | 界面随之变亮或变暗；两套主题下文字、面板、网格、坐标轴均可读 |
| V-8.5 | 观察动效 | 时长 150–250ms，有缓动 |
| V-8.6 | 打开任一弹窗（契约 C-17） | 圆角约 20px、背景毛玻璃、遮罩半透明；出现/消失为淡入淡出 + 轻微位移，无弹跳 |
| V-8.7 | 亮暗主题来回切换三次 | **函数颜色逐值不变**：每张卡片色值、曲线色、原始点色、标注色与切换前完全相同 |

---

## 8. 验收协议

1. 每个模块实施完成后输出【需要人工验证】四段模板并**立即停轮**（模板见 `CONTRACT.md` §2.5）。
2. 用户贴回终端输出后逐用例比对实得 vs 期望；出现 FAIL 先分诊：
   - **验证脚本缺陷**（期望值笔误、错误类型期望不符）→ 只修脚本，core 文件不动，并明说；
   - **内核缺陷** → 回退到方案/修正轮处理，报 bug 而非改期望值迁就。
3. **不允许**以「跑完没报错、退出码 0」判定通过；通过标准是逐行 `[OK]` + 末行 `全部断言通过`，且期望值与业务语义吻合。
4. 绘图与交互阶段以 §7 清单逐项肉眼确认，用户明确说「通过」才关闭该模块。
