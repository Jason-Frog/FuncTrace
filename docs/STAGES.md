# STAGES.md — 分段实施思路（FuncTrace v1.0）

> **定位**：本文是**实施指南**，不新增任何裁定、不改任何常量。
> 真源分工：裁定 → `CONTRACT.md` §4；任务编号与验收 → `TASKS.md`；算法 → `DATA.md`；接口签名 → `API.md`；用例与期望值 → `TEST.md`；功能与交互 → `SPEC.md`；目录与依赖 → `ARCH.md`。
> 本文与上述文档冲突时，**以上述文档为准**，并回到本文修正。

---

## 0. 通用纪律（每阶段都适用）

| 项 | 要求 |
|---|---|
| 循环 | 每个模块走 `CONTRACT.md` §2：方案（≤30 行、5 段）→ 等「准了」→ 实施（只建清单内文件、回复贴完整代码）→ 输出【需要人工验证】并**停轮** → 用户贴回终端输出 → 逐项核对 → 关闭 |
| 读文档 | 动手前先读本文对应阶段列出的文档章节，**先读磁盘现状再写方案**，不凭记忆 |
| 范围 | 只改清单内文件；清单外一律不动；已关闭模块的文件不碰（除非用户点名回改） |
| core 纪律 | `src/core/**` 零 DOM / 零 Vue / 零 Pinia / 零文件读写 / 零第三方数值库；纯函数或工厂函数；入参不可变、返回新对象 |
| 类型纪律 | `strict` + `noUncheckedIndexedAccess`；禁止 `as any`、禁止未判空的 `!` |
| 常量纪律 | 跨模块常量只在 `src/core/appMeta.ts` 定义一次，消费方 `import` 比较，禁止字面量 |
| 验证口径 | core 模块 → `npx tsx debug/debug-<模块名>.ts` 抽样点坐标对照；绘图与交互 → `TEST.md` §7 肉眼清单逐项确认 |
| 禁止 | 自己跑命令/开浏览器代替用户验证；以「没报错、退出码 0」判定通过；顺手改无关文件 |
| 收尾 | 每阶段结束输出汇总表（`TASKS.md` 末节格式）+ 端到端链路是否已串通 + 挂账清单 |

**阶段内模块顺序**：按 `TASKS.md` 的 `T<阶段>.<序号>` 递增执行；同一阶段内标注「可并行」的模块可任选顺序，但每个模块仍独立走完整 gated 循环。

---

## 1. 阶段总览与依赖

| 阶段 | 主题 | 依赖 | 可与谁并行 | 主要验证方式 |
|---|---|---|---|---|
| 0 | 工程初始化 | — | — | CLI 打印常量 + `pnpm dev/build` + 推送后人工访问 Pages |
| 1 | 绘图内核 | 0 | 阶段 2 | CLI（VP/TK/SM）+ 肉眼 V-1.x |
| 2 | 拟合引擎 | 0 | 阶段 1 | CLI 黄金样例抽样点对照 + 随机自洽 + 可复现性 |
| 3 | 表达式绘图 | 1、2 | — | CLI（EX）+ 肉眼 V-3.x |
| 4 | 打点与模式隔离 | 1、2、3 | — | CLI（PK）+ 肉眼 V-4.x |
| 5 | 函数单元与卡片 | 2、3、4 | — | CLI（S/PAL/BOX）+ 肉眼 V-5.x |
| 6 | 历史与擦除 | 5 | — | CLI（HIS）+ 肉眼 V-6.x |
| 7 | 导入导出 | 5、6 | — | CLI（IO 往返）+ 肉眼 V-7.x |
| 8 | 面板、快捷键与样式 | 5、6、7 | — | 肉眼 V-8.x |
| 9 | 性能与稳定性 | 全部 | — | 人工测帧率 + 四浏览器矩阵 |
| 10 | 交付 | 全部 | — | 人工走查需求 22 章总验收 |

**关键排期事实**：阶段 2（拟合引擎）**完全不碰 UI**，只依赖阶段 0，可与阶段 1 并行，且是全项目风险最高的部分——建议优先排它。阶段 8 之前的所有 UI 骨架只做「能跑通链路」的最小实现，视觉统一留到阶段 8（见 §UI 视觉规范）。

**跨阶段强约束**（违反即视为方案不合格）：

1. `src/core/geometry/boxes.ts`（内容包围盒归属）**落 T5.5**，不在阶段 1——`computeAutoRange` 在 T1.1 是纯函数（收 `BoundingBox[]`），`buildContentBoxes(units, view)` 需要 `FunctionUnit`，阶段 1 没有（裁定 C-21）。
2. `src/core/fit/evaluate.ts`（系数求值六函数）**落 T2.11**，是阶段 3 曲线渲染层的硬依赖（裁定 C-16）。
3. 阶段 5 依赖阶段 2、3、4：T5.5 的 `buildContentBoxes` 需要能读到曲线采样结果与原始点。
4. T0.1 的范围**必须含 `.github/workflows/pages.yml`**（`CONTRACT.md` §2.3 自检清单要求「方案清单含全部工具链配置文件」）；T0.2 只是推送后人工验证，不新建文件。

---

## 2. 阶段 0：工程初始化

**目标**：把工具链、目录骨架、跨模块冻结常量一次性定死，后续阶段只 import 不重复定义。

**干什么**

| 任务 | 内容 |
|---|---|
| T0.1 | 工具链骨架（含 `.github/workflows/pages.yml`）+ `appMeta.ts` 冻结常量 + `errors.ts` + `debug-appmeta.ts` |
| T0.2 | 推送触发 GitHub Pages 流水线并人工访问确认（**不新建文件**，只验证 T0.1 建好的 `pages.yml` 生效） |

> **T0.1/T0.2 边界**：`pages.yml` 由 T0.1 一次建齐（`CONTRACT.md` §2.3 自检清单要求方案清单含全部工具链配置文件，漏了会在方案阶段被拦）；T0.2 只做「推送 → Actions 跑通 → 人工访问 Pages」的验证，不写任何文件。

**怎么干**

1. `package.json` 只放依赖与 scripts，**必须含 `"type": "module"`**（否则 `.ts` 走 tsx 尚可，但 `.js` 产物与 Node 直跑会按 CommonJS 解析）。
2. `tsconfig.json`：`strict: true`、`noUncheckedIndexedAccess: true`、`moduleResolution: bundler`。
3. `vite.config.ts`：`base: './'`（Pages 子路径不 404）。
4. `tailwind.config.js`：`darkMode: 'class'`（初始值由系统偏好决定，见 §UI）、主题变量映射到 CSS 变量。
5. `src/core/appMeta.ts`：把 `API.md` §1.2 的常量**逐字落盘**（`LIMITS`、`MODE`、`TOOL`、`EXPRESSION_SOURCE`、`POINT_KIND`、`FIT_TYPE`、`FIT_TYPE_PRIORITY`、`FIT_CONFIDENCE`、`FIT_THRESHOLDS`、`RENDER`），全部 `Object.freeze`，数组双层冻结。
6. `src/core/errors.ts`：`AppError` + `ERROR_CODE`（取值真源 = `API.md` §12）。
7. `debug/debug-appmeta.ts`：逐个打印常量名与值，并断言 `Object.isFrozen`、数组内层冻结、优先级数组长度 10 且首项为 `constant`。
8. `src/App.vue` / `src/main.ts`：仅骨架（一个空容器 + 主题 class 初始化），**不含任何业务 UI**。
9. `.github/workflows/pages.yml`（**属 T0.1 范围**）：`pnpm install --frozen-lockfile` → `pnpm build` → `actions/upload-pages-artifact` → `actions/deploy-pages`；`base: './'` 保证子路径资源不 404。

**看哪些文档**：`ARCH.md` §3 目录、§4 技术栈与决策点 D-1/D-2、§9 部署；`API.md` §1.2 常量全文、§12 错误码表；`CONTRACT.md` §3 冻结规则、§6 debug 契约；`TEST.md` §2 脚本清单；需求 v1.5 第 20 章。

**编写范围**：`package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`postcss.config.js`、`tailwind.config.js`、`.gitignore`、`.github/workflows/pages.yml`、`src/main.ts`、`src/App.vue`、`src/styles/main.css`、`src/core/appMeta.ts`、`src/core/errors.ts`、`debug/debug-appmeta.ts`。**清单外一律不动**（尤其不得提前建任何 `src/core/geometry`、`src/core/fit` 文件）。

**验证**：`npx tsx debug/debug-appmeta.ts`（全部 `[OK]` + 末行「全部断言通过」）；`pnpm dev` 起得来；`pnpm build` 出 `dist`；T0.2 推送后人工访问 Pages。

**出口条件**：本地可运行、构建产物可用、常量冻结、Pages 可访问。

**本阶段不做**：任何业务逻辑、任何业务组件、任何 core 算法文件。

---

## 3. 阶段 1：绘图内核

**目标**：世界↔屏幕双向映射、刻度自适应、曲线采样与间断、轴网格渲染、平移缩放、面板切换 resize 管线。

**干什么**：T1.1 viewport → T1.2 ticks → T1.3 sampling → T1.4 轴网格渲染 → T1.5 平移缩放 → T1.6 面板 resize 接入。

**怎么干**

1. **viewport**：`createViewport(size, range)` / `resizeViewport` / `worldToScreen` / `screenToWorld` / `zoomAt(vp, sx, sy, factor)` / `panBy` / `computeAutoRange(boxes)` / `fitRangeToCanvas`；同文件导出 `BoundingBox` 接口。
   - `scale` 由**短边**决定，保证横纵单位长度在屏幕上等值（需求 3.5）。
   - `zoomAt` 必须让 `(sx, sy)` 对应的数学坐标原地不动（锚点不动，误差 ≤ 1e-9）。
   - `computeAutoRange(boxes: readonly BoundingBox[])`：**纯函数**，只收包围盒数组——包围盒向外扩 10%；空数组回落 `[-10,10]²`。**本阶段不含 `buildContentBoxes`**（需要 `FunctionUnit`，落 T5.5，裁定 C-21）。
   - `fitRangeToCanvas`：宽高比不匹配时**扩展短边方向**，输入矩形完全可见（裁定 C-6）。
   - 尺寸/DPR/范围非法一律抛 `AppError(RANGE_INVALID)`。
2. **ticks**：`niceStep(span, targetCount)` 只产出 `{1,2,5} × 10^k`；`generateTicks` 主刻度全落在视口内，次刻度数 = 主刻度数 × `minorPerMajor`。
3. **sampling**：视口 x 区间均匀取样 → 逐点求值 → 间断检测（裁定 C-23）→ 分段输出；视口外区间不产线段；总段数 ≤ `maxSegments`。
   - 间断判据（**写死，不留模糊表述**，裁定 C-23）：① 阈值基数 `m = max(median(有限 |Δy_i|), 1e-12)`——只取**有限**差值的中位数，并兜底一个极小正数，防止 `m = 0` 时全平序列被全断或除零；② 求值结果为 `NaN` / `±Infinity` **必断**（与 `jumpFactor` 无关）；③ 相邻点 `|Δy_i| > jumpFactor × m` 断，`jumpFactor` 缺省 `4`。
4. **渲染**：`renderer` 统一持有 DPR 缩放与图层顺序；`layerAxes` 画轴、主次网格、刻度标签；所有重绘走单次 `requestAnimationFrame` 合并。
5. **交互**：鼠标拖拽平移、滚轮锚点缩放、双指捏合/拖动；触摸与鼠标事件互斥去重。
6. **面板切换**：面板展开收起**只允许**触发 `resizeViewport`（尺寸 → DPR → 映射 → 重绘），禁止只改 canvas 宽高（需求 3.5）。

**看哪些文档**：`API.md` §3（含 §3.4 `BoundingBox` / `buildContentBoxes`，本阶段只做 `computeAutoRange`）；`DATA.md` §11 数值稳定性；`SPEC.md` F.C.*、F.M.*；`TEST.md` VP/TK/SM 用例（VP-01…VP-08、TK-01…TK-03、SM-01…SM-05）与 V-1.1…V-1.9；`CONTRACT.md` C-6、C-21、C-23；需求 v1.5 第 3.5、9 章。

**编写范围**：`src/core/geometry/{viewport,ticks,sampling}.ts`、`debug/debug-{viewport,ticks,sampling}.ts`、`src/render/{renderer,layerAxes}.ts`、`src/view/{CanvasView,LeftPanel,RightPanel,FloatingEntry,RightEdgeTrigger}.vue`（后四个为占位骨架）、`src/stores/view.ts`。
**本阶段不建** `src/core/geometry/boxes.ts`（落 T5.5）。

**验证**：三个 CLI 脚本全 `[OK]`（含 SM-05：突变处必断、全平序列不产生任何断点、`NaN`/`±Infinity` 必断）；肉眼 V-1.1…V-1.9（正圆不变形、锚点不动、2x 屏清晰、面板收起不变形、手动范围进入锁定）。

**出口条件**：缩放拖拽顺滑、横纵比例恒定、面板切换不变形。

**本阶段不做**：曲线/原始点/标注渲染（阶段 3、4）、任何拟合（阶段 2）、卡片与弹窗（阶段 5）。

---

## 4. 阶段 2：拟合引擎

**目标**：十类候选的求解与适用判定、残差计算、精确通过判定、优先级排序、失败判定、边界情形；接口化封装并附测试用例集，**先独立跑通再接入交互**（需求 21 阶段 2 原文）。

**干什么**：T2.1 类型+预处理+指标 → T2.2 数值工具 → T2.3 多项式 → T2.4 模板族 → T2.5 傅里叶 → T2.6 反函数 → T2.7 隐函数+等值线 → T2.8 多元 → T2.9 复变 → T2.10 排序与主流程 → **T2.11 系数求值入口（`evaluate.ts`）**。

**怎么干**

1. **先类型后算法**：`types.ts` 把 `RawPoint / CandidateRecord / FitMeta / FitOutcome / SkipReason / FailReason / FitOptions / Preprocessed` 一次定死（`API.md` §2、§5.1）。`CandidateRecord` 带 `scale` 与 `epsilon` 两个字段（本次求解所用的因变量尺度与绝对容差），`FitMeta` 同样记录。
2. **预处理**（`DATA.md` §3）：类型防御 → 非有限值过滤（记 `dropped`）→ kind 一致性（混合抛 `KIND_MIXED`）→ 去重（记 `duplicates`）→ 全序排序 → **四尺度** + 极差 → 多项式归一化参数 `cx` / `sx`。
   - `scaleX = max(1, max|x|)`、`scaleY = max(1, max|y|)`、`scaleZ = max(1, max|z|)`（非 `real3` 时为 1）、`scaleW = max(1, max(|wRe|, |wIm|))`（非 `complex` 时为 1）。
   - `cx` = x 均值、`sx = max|x − cx|`（**多项式归一化专用，与 `scaleX` 无关**，`xRange = 0` 时 `sx = 0`）。
   - `scaleFor(type, p)` 把类型映射到本次求解的**因变量尺度**：常数/一次/二次/三次/初等复合/傅里叶 → `scaleY`；反函数 → `scaleX`；隐函数 → `max(scaleX, scaleY)`；多元 → `scaleZ`；复变 → `scaleW`。
   - **调用纪律**：`scaleFor` **只在 `fitPoints` 主流程调用一次**，算出 `ctx.scale` 后传给各 solver；solver **只读 `ctx.scale` / `ctx.epsilon`，不得自行调用 `scaleFor`**（裁定 C-18）。
3. **数值工具**（`linalg.ts`）：Householder QR 最小二乘（**不用法方程**）、小规模 SVD/特征向量（隐函数用）、Levenberg–Marquardt（`LM_MAX_ITER=50`、`LM_TOL=1e-10`、λ 自适应）。
4. **逐类 solver**：每个类型一个文件、每类都产出 `CandidateRecord`（即使 `applicable: false`）；不可解**不抛错**，只写 `skipReason`。
   - 多项式：归一化变量 `u = (x−cx)/sx` 上做 QR，再 `composeAffine` 回代到 x 标准基（避免手写展开）；残差按 `ctx.scale` 归一。
   - 初等复合：17 个模板族，定义域预检 → 线性化/频率网格初值 → LM 精算 → 不收敛记 `not-converged`。
   - 反函数：**以 y 为自变量重跑多项式与模板族**，因变量是 x，因此 `ctx.scale` **必须为 `scaleX`**（内部复用同一个 ctx，不得中途再算 `scaleFor`）；再做数据层 + 模型层单调性校验，无解析反解就写 `x = g(y)` 参数式。
   - 隐函数：二元二次 6 系数，`‖a‖=1` 取最小奇异向量，三条退化检查，残差用 `ctx.scale = max(scaleX, scaleY)` 归一，等值线用 marching squares。**开工前先解决挂账 H-6**（`paramCount` 写 5 但系数是 `a0…a5` 共 6 个，两者必须定死一致，见 `TASKS.md` 挂账清单）。
   - 傅里叶：`ω = 2π/(b−a)`，`K = 1..Kmax` 逐个 QR，`Kmax = min(LIMITS.FOURIER_MAX_TERMS, floor((n − 1 − minRedundancy) / 2))`（裁定 C-4）。
   - 多元 / 复变：仅对应 kind 求解（裁定 C-15）。
5. **指标**（`metrics.ts`）：`RMSE`、`nRMSE = RMSE / ctx.scale`（**不是固定除以 y 的尺度**，按类型取因变量尺度）、`maxResidual`、`R²`（`SS_tot = 0` 时按全零残差判 1）、精确通过（`maxResidual ≤ ctx.epsilon` → `exact`，`nrmse` 记 0）、接受（≤1%）、低可信（1%~5%）、淘汰（>5%）。`ctx.epsilon = FIT_THRESHOLDS.EPSILON_SCALE × ctx.scale`。
6. **排序与主流程**（`rank.ts` + `index.ts`）：自动采用池（可解 + **非冗余** + 达标）按 `FIT_TYPE_PRIORITY` → `paramCount` → `order` → `terms` → `nrmse` → `key` 取最小；**低可信池同样排除 `redundant === true` 的候选**，不弹窗自动采用；否则 `failed` 并按 **`nrmse` 最小**取 `best`（与优先级规则不可混用）。
7. **冗余自由度动态可调（裁定 C-1）**：`redundant = n < paramCount + minRedundancy`，`minRedundancy` 来自 `FitOptions.minRedundancy`，缺省 `FIT_THRESHOLDS.REDUNDANCY_MIN = 1`；**常数/一次/二次/三次恒 `redundant = false`**（多项式豁免，避免「点数恰等于参数数时高阶插值恒精确」误伤常规用法），非多项式候选命中时写 `notes` 提示「插值解，自由度为 0」；非法值抛 `AppError(FIT_OPTION_INVALID)`。
8. **参数校验（裁定 C-13）**：锁定类型时 `minRedundancy` **强制为 0**，优先于调用方传值；`fourierTerms !== null && lockType !== 'fourier'` 抛 `AppError(FIT_OPTION_INVALID)`，不产生任何候选记录。
9. **可复现性**：无随机数、无时钟；同输入重复运行结果 JSON 逐字节一致。
10. **系数求值入口**（T2.11，`core/fit/evaluate.ts`，裁定 C-16）：提供六个纯函数，**渲染层只允许通过它们求值，禁止重新解析 `fittedExpression`**——`evaluateFit(meta, x)` / `evaluateInverseX(meta, y)` / `evaluateImplicitF(meta, x, y)` / `sampleImplicitContour(meta, view)` / `evaluateMultivariateZ(meta, x, y0)` / `evaluateComplexProjection(meta, x)`；六函数一律只读 `meta.coefficients` 与 `meta.type`，不看表达式字符串。

**看哪些文档**：`DATA.md` §3–§6、§8；`API.md` §2、§5（含 §5.4 求值六函数）、§12；`CONTRACT.md` C-1…C-16、C-18、§5 错误分型；`TEST.md` §3 黄金样例 G-01…G-10、§4 边界 B-01…B-14（含 B-02c / B-07e…B-07g / B-11c / B-12b）、§6 随机自洽；需求 v1.5 第 7 章、第 23 章风险表。

**编写范围**：`src/core/fit/{types,preprocess,metrics,linalg,polynomial,templates,fourier,inverse,implicit,multivariate,complex,rank,index,evaluate}.ts`、`debug/debug-fit-{preprocess,polynomial,templates,fourier,inverse,implicit,multivariate,complex,rank,evaluate}.ts`。**不碰任何 `.vue` / `src/render` / `src/stores`**。

**验证**：每个 solver 脚本的抽样点坐标对照（`x → 实得 y（期望 y，差值）`）全 `[OK]`；B 系列边界全 `[OK]`；`debug-fit-evaluate.ts` 六函数与原系数回代逐项对照；随机自洽 `N/M 通过`；同输入两次运行 JSON 逐字节相同。

**出口条件**：十类候选全部产出记录；G-01…G-10 抽样点全部匹配；结果稳定可复现；求值六函数可用（阶段 3 的渲染层硬依赖）。

**本阶段不做**：UI 接入、store、表达式解析、曲线渲染。

---

## 5. 阶段 3：表达式绘图

**目标**：解析、采样、间断处理、曲线渲染、标注渲染与避让。

**干什么**：T3.1 解析与求值 → T3.2 曲线渲染层 → T3.3 标注与避让。

**怎么干**

1. **解析**（`core/expr/parse.ts`，**唯一允许依赖 math.js 的目录**，决策点 D-1）：剥离 `y =` / `f(x) =` / `z =` / `w =` 前缀 → math.js 解析 → 变量白名单校验（`real2` 仅 `x`；`real3` 允许 `x`、`y`；`complex` 允许 `z`，裁定 C-14）→ 未知符号抛 `EXPR_UNKNOWN_SYMBOL`、语法错抛 `EXPR_SYNTAX`。
   - `normalized` 的定义**写死为「剥掉前缀后只做首尾 `trim`，不改写内部任何字符」**（裁定 C-23）：`'y = x^2 + 1'` → `'x^2 + 1'`；`'f(x) = sin(2*x)'` → `'sin(2*x)'`；`'y = 2x'` → `'2x'`（隐式乘法保留原样，不补 `*`）。**禁止**做符号替换、空格归一、常量折叠——否则导出再导入会认不回来。
2. **求值**（`evaluate.ts`）：批量求值；`ln(-1)` 之类**返回 `NaN` 不抛错**；隐式乘法 `2x` 成立。
3. **曲线渲染**（`layerCurves.ts`）：复用 `sampling` 的分段结果；视口裁剪；预留降采样入口（阶段 9 接入）；**拟合曲线必须调用 `core/fit/evaluate.ts` 的求值六函数**（T2.11，裁定 C-16），只读 `fitMeta.coefficients`，**禁止重新解析 `fittedExpression` 字符串**。
4. **标注**（`core/labels/placement.ts` + `layerLabels.ts`）：以曲线采样点为候选锚点，依次尝试左右上下偏移，选首个不与已有标注、不与其他曲线重叠的位置；字号**由调用方算好一个单值**传入（`computeLabelFontSize(canvasHeightPx)`，T3.3），`placeLabels` 内部只做 `[RENDER.LABEL_FONT_MIN, RENDER.LABEL_FONT_MAX]` clamp，**不在布局里再算一次**（裁定 C-23，避免「传入字号」与「实际绘制字号」两套口径）；共存状态带「手动」「拟合」标签；隐藏函数不渲染标注。

**看哪些文档**：`DATA.md` §1 表达式语法、§7 特殊曲线渲染、§8.4 渲染契约；`API.md` §4、§5.4 求值六函数、§10；`SPEC.md` F.L.*；`CONTRACT.md` C-14、C-16、C-23；`TEST.md` EX-01…EX-08 与 V-3.1…V-3.7；需求 v1.5 第 10 章。

**编写范围**：`src/core/expr/{parse,evaluate}.ts`、`debug/debug-expr.ts`、`src/render/layerCurves.ts`、`src/core/labels/placement.ts`、`debug/debug-labels.ts`、`src/render/layerLabels.ts`。**本阶段不新建任何拟合求值函数**（已在 T2.11 完成）。

**验证**：`debug-expr.ts` 全 `[OK]`；`debug-labels.ts` 标注矩形两两不相交；肉眼 V-3.1…V-3.7（`1/x` 断开、`tan` 奇点断开、`ln` 只画 `x>0`、标注避让、跟随缩放、错误表达式行内提示不崩溃）。

**出口条件**：复杂表达式正确成图并标注。

**本阶段不做**：原始点渲染、拾取、模式隔离、卡片。

---

## 6. 阶段 4：打点与模式隔离

**目标**：采集、事件隔离、点击拾取、坐标浮窗、选中高亮。

**干什么**：T4.1 拾取判定 → T4.2 模式隔离事件层 → T4.3 原始点渲染与状态 → T4.4 落点触发拟合闭环。

**怎么干**

1. **拾取**（`core/pick/pick.ts`）：把点击位置换算为数学坐标，对每条可见曲线算像素距离；`≤ 8px` 命中；多条命中取最近，距离相同取 `layerOrder` 更大者；空白返回数学坐标且无所属函数；命中时返回 `unitId` 与**当前渲染表达式**。
2. **模式隔离**（`CanvasView.vue`）：单一 pointer 入口 + `SPEC.md` §4.2 的「模式 × 工具 × 手势」分派表；浏览模式**不产生任何采集点**；触摸与鼠标按 `pointerType` 互斥去重，避免重复触发。
3. **点渲染**（`layerPoints.ts`）：实心圆、直径 8、1.5px 白描边；悬停放大 + 坐标；选中态外扩环形高亮；隐藏函数的点随卡片隐藏。
4. **闭环**（`stores/project.ts`）：落点 → `addPoint`（重复点返回标记、不入集）→ 状态机迁移 → `fitPoints` → 写回 `fittedExpression / expressionSource / fitMeta` → 历史压栈 → 标 dirty → rAF 重绘 → 卡片刷新。
   - `status='failed'` 时暂存 `pendingFit`，不写回、不压栈、不打开弹窗（弹窗落阶段 5 T5.4）；待决期间新原始点立即显示，旧拟合曲线不渲染，用户选择后按 C-19 写回/回退。
   - 弹窗期间**模态遮罩挡住其他操作，全局快捷键失效**；用户选完才执行 `resolveFitFailed(pendingFit, choice)`，把「触发失败的那次操作 + 用户选择的结果」**合并成一条补丁**压栈（不是两条）。
   - 五分支写死：采用最优（`after` = 新点集 + `best` 拟合 + `confidence='low'`）压一条；指定类型重解（同上，类型换成用户所选）压一条；**放弃本次拟合**（需求 7.7 原始点一律保留，`after` = 新点集 + 无拟合）压一条；锁定冲突下**放弃本次改动**（`after === before`，回退点集）**不压栈**；`lock-unsatisfiable` 无可选项时直接回退、不压栈。
5. **坐标浮窗**：数值保留六位有效数字并去尾随零；点击外部或 Esc 关闭。

**看哪些文档**：`API.md` §9、§6（含 `PendingFit` / `FitResolution` / `resolveFitFailed` / `resolveLockConflict`）；`SPEC.md` §4.2 手势矩阵、§4.3 弹窗清单、F.M.*、F.T.*；`CONTRACT.md` C-19；`TEST.md` PK-01…PK-05 与 V-4.1…V-4.8；需求 v1.5 第 4、6、11 章。

**编写范围**：`src/core/pick/pick.ts`、`debug/debug-pick.ts`、`src/view/CanvasView.vue`（事件层）、`src/render/layerPoints.ts`、`src/stores/project.ts`（含 `pendingFit` 字段）、`src/view/CoordinatePopover.vue`。
**本阶段不建弹窗组件**（`FitFailedModal` / `LockConflictModal` 落 T5.4），只保证 `pendingFit` 状态与 `resolve*` 接口就位。

**验证**：`debug-pick.ts` 全 `[OK]`；肉眼 V-4.1…V-4.8（浏览模式绝不产生点、选中高亮、悬停放大、橡皮擦/框选预览、双指不重复触发）。

**出口条件**：模式切换无串扰、拾取准确。

**本阶段不做**：卡片 UI、颜色池、历史栈内核、导入导出。

---

## 7. 阶段 5：函数单元与卡片

**目标**：状态机、双表达式并存、新建/复制/删除/显隐/排序、颜色池、透明度、200 上限、**内容包围盒（自适应范围的数据来源）**。

**干什么**：T5.1 函数单元与状态机 → T5.2 颜色池 → T5.3 卡片 UI → T5.4 200 上限与失败弹窗 → **T5.5 内容包围盒（`boxes.ts`）**。

**怎么干**

1. **状态机**（`core/model/functionUnit.ts`）：按需求 5.5 表实现为**纯函数**（`submitExpression` / `addPoint` / `removePoints` / `clearExpression` / `clearPoints` / `applyFitOutcome`），每个动作返回新对象 + `needsRefit` 标记；「修改 manualExpression 不触发重新拟合」是硬要求。同文件另导出 `PendingFit` / `FitResolution` 类型与 `resolveFitFailed` / `resolveLockConflict` 两个纯函数（裁定 C-19），**它们只产出 after 快照，不碰历史栈**。
2. **颜色池**（`core/color/palette.ts`）：三段生成共 240 色（前 32 手工高辨识、128 色相环等距、80 备用），相邻两色满足 `|ΔH| ≥ 15°` 或 `|ΔL| ≥ 0.12`；`assigned` / `nextIndex` / `customAssigned` 三态；新建与复制都取下一个未分配色；删除释放；手动改色标记占用；池耗尽抛 `COLOR_POOL_EXHAUSTED`，不循环复用。
3. **卡片 UI**：双表达式各带「手动」「拟合」标签与各自的「以拟合结果填充」按钮；信息区展示类型、阶数/项数、全部系数、点数、R²、nRMSE、最大残差；**`confidence === 'low'` 时必须显示「低可信度」徽标**（裁定 C-2）；反函数几乎不胜出时给出「锁定类型」引导文案（挂账 H-5）。
4. **上限与弹窗**：达 200 条时新建与复制均拒绝并提示；拟合失败三选一弹窗、锁定冲突二选一弹窗、删除/清空二次确认弹窗（统一走 §UI 的弹窗规范）。
   - **模态纪律**：拟合失败与锁定冲突弹窗**必须选一项才能关闭**，Esc 与点遮罩都不关闭，且弹窗期间全局快捷键失效（否则会出现「弹窗未关但已压栈」的错位）；删除/清空二次确认弹窗**可** Esc / 点遮罩关闭（等价于取消）。
5. **内容包围盒**（T5.5，`core/geometry/boxes.ts`，裁定 C-21）：`buildContentBoxes(units, view): BoundingBox[]`——只收集**可见**函数的内容：手动表达式曲线采样点、拟合曲线采样点（走 T2.11 求值六函数）、原始点；隐藏函数不参与；傅里叶只在有效区间内取、反函数只取数据值域内、隐函数取等值线段端点。结果交给 T1.1 已就位的纯函数 `computeAutoRange(boxes)`。
   - **不在本阶段改 `computeAutoRange`**——它自 T1.1 起就是只收 `BoundingBox[]` 的纯函数；本阶段只补「谁生产包围盒」。

**看哪些文档**：`DATA.md` §9 函数单元与状态机、§10 颜色池生成算法、§12 内容包围盒规则；`API.md` §6（含 `PendingFit` / `resolveFitFailed` / `resolveLockConflict`）、§7、§3.4；`SPEC.md` F.U.*、F.K.*、§4.4 卡片信息区、§4.3 弹窗清单；`CONTRACT.md` C-2、C-19、C-21；`TEST.md` S-01…S-17、PAL-01…PAL-07 与 V-5.1…V-5.9，以及 `debug-geometry-boxes.ts` 对 `DATA.md` §12 六条取盒规则的逐条断言；需求 v1.5 第 5、8、9 章。

**编写范围**：`src/core/model/functionUnit.ts`、`debug/debug-function-unit.ts`、`src/core/color/palette.ts`、`debug/debug-palette.ts`、`src/core/geometry/boxes.ts`、`debug/debug-geometry-boxes.ts`、`src/view/{FunctionCard,LeftPanel}.vue`、`src/stores/project.ts`、`src/view/modals/{FitFailedModal,LockConflictModal,ConfirmModal}.vue`。

**验证**：三个 CLI 脚本（`debug-function-unit.ts` / `debug-palette.ts` / `debug-geometry-boxes.ts`）全 `[OK]`；肉眼 V-5.1…V-5.9（连续新建配色、复制重新配色、隐藏不参与自适应、拖拽换序改图层、共存双表达式、200 上限、失败三选一、低可信徽标、弹窗模态不可取消）。

**出口条件**：全部操作正确、状态迁移符合需求 5.5。

**本阶段不做**：历史栈内核（阶段 6）、导入导出（阶段 7）、主题与视觉统一（阶段 8）。

---

## 8. 阶段 6：历史与擦除

**目标**：双栈、重做清空规则、入栈范围、三种删点方式。

**干什么**：T6.1 双栈内核 → T6.2 入栈范围接入 → T6.3 三种删点方式。

**怎么干**

1. **双栈**（`core/history/stack.ts`）：撤销栈与重做栈各 100 步；`push` 清空重做栈；`undo`/`redo` 互搬；空栈返回 `null`；深度超限丢最旧一条。
2. **补丁原子性与结构共享**（裁定 C-20）：补丁记录 `before/after`，三种形状——
   - `points`：点集变更，**必须原子包含拟合三元组**（`fittedExpression` / `expressionSource` / `fitMeta`），否则撤销一次会出现「点回来了但拟合结果对不上」的错位；
   - `unitFields`：`Partial<UnitFields>` + **同时带 `colorPool` 快照**（改色/新建/删除/复制都动颜色池，撤销必须把池一起回退）；
   - `unitList`：`{ functions, colorPool }`（新建/删除/复制/排序/导入整工程）。
   - 未变化的 `points` 数组**必须复用同一引用**（需求 23「历史栈内存」）；对外快照嵌套对象单独拷贝或冻结。
3. **入栈范围**：15 项入栈（新增/删除/修改点、清空点集、新建/删除/复制函数、修改手动表达式、修改拟合类型、颜色、透明度、显隐、图层顺序、导入工程）；9 项不入栈（平移、缩放、面板收起、网格开关、视图锁定、坐标轴样式、模式切换、选中变化、弹窗开关）。**撤销任一涉及颜色池的操作后，`assigned` / `nextIndex` / `customAssigned` 三项必须全部回退**（HIS-08/09）。
4. **三种删点**：单击删除（Delete / 右键菜单）、橡皮擦（拖动中实时预览、**松手一次性压栈**）、框选（先显示命中数量再删）。三种均入栈可撤销。

**看哪些文档**：`API.md` §8（含 `UnitFields` / 三种补丁形状）；`SPEC.md` F.H.*、F.T.*；`CONTRACT.md` C-20；`TEST.md` HIS-01…HIS-09、随机自洽与 V-6.1…V-6.4、V-4.6/V-4.7；需求 v1.5 第 12 章。

**编写范围**：`src/core/history/stack.ts`、`debug/debug-history.ts`、`src/stores/history.ts`、各 store action 改造（含 `colorPool` 纳入补丁）、`src/view/CanvasView.vue`（橡皮擦/框选）。

**验证**：`debug-history.ts` 全 `[OK]`（含 HIS-07 补丁原子性、HIS-08/09 颜色池回退）+ 随机自洽；肉眼 V-6.1…V-6.4（5 步全撤销、撤销后新操作清空重做、视图操作不入栈、三种删点可撤销）。

**出口条件**：任意序列可完整回退与前进。

**本阶段不做**：导入导出、主题。

---

## 9. 阶段 7：导入导出

**目标**：五种导出、打印视图、剪贴板、拖拽导入、字段识别、预览确认、校验容错、版本迁移。

**干什么**：T7.1 工程文件 → T7.2 文本与 Markdown → T7.3 CSV → T7.4 图片导出 → T7.5 打印与剪贴板 → T7.6 导入预览与拖拽。

**怎么干**

1. **工程文件**（`.ftrc`）：`serializeProject` / `parseProject`；顶层字段按需求 16.1；`schemaVersion` 高于当前拒绝导入（`IMPORT_VERSION_TOO_NEW`），低于当前按迁移补默认值；往返后逐字段 `===`（含 `view`、`panels`、`axisStyle`、`colorPool`、`functions` 顺序）。
2. **文本与 Markdown**：导出模板与识别规则**共用同一字段定义**（`core/io/fields.ts`），避免「导出后认不回来」。分两层，**两层都要实现**：
   - **字段层（六条识别规则，需求 15.3 / F.I.5）**：表达式、颜色、坐标点、拟合类型与指标、可见状态、手动/拟合标签优先。
   - **分组层（裁定 C-22，`DATA.md` §9.4 五条，顺序固定、先命中先归属）**：① `##` 及以上标题或 `### 函数 N` 开新块；② `函数 N` / `[N]` / `#N` 开头开新块；③ 全文无上述标记时每遇一个表达式行即开新块；④ 带「手动」标签归 `manualExpression`、带「拟合」标签归 `fittedExpression`、无标签默认归 `manualExpression`；⑤ 无法归属的行记入 `ParseReport.skipped` 且**必须带原始行号**（不猜归属）。
   - 表达式行判定：剥离前缀后能过 `parseExpression` 且非空白；空行、注释行、纯说明文字不单独成块。
3. **CSV**：列 = 函数序号、手动表达式、拟合表达式、颜色、x、y、是否原始点；无点函数输出一行、坐标列空。导入三形态：仅 x/y 两列 → 单函数；含函数序号列 → 按列分组；含三列以上数值 → `kind='real3'`。
4. **图片导出**：离屏渲染仅绘图区（轴、网格、曲线、原始点、标注），不含面板/浮动入口/弹窗/选中光晕/悬停提示；倍率 1x/2x/3x、背景 白/透明/深色、是否含网格、隐藏函数策略（不显示/20%/正常）；裁剪范围与当前可视区域严格一致。
5. **打印与剪贴板**：打印视图仅绘图区 + 函数清单，A4 横向；Markdown 一键复制并提示成功。
6. **导入**：点击选择或拖拽到画布；解析结果**先出预览**（函数数量、每张卡片表达式与点数），确认后才写入，取消则无任何改动；字段缺失跳过并在报告说明；超 200 条提示并允许放弃；**导入作为单一操作入历史栈**（`unitList` 补丁，含 `colorPool`，一次撤销回到导入前完整状态）。

**看哪些文档**：`API.md` §11、§12；`DATA.md` §9 工程文件结构、§9.4 文本分组规则；`SPEC.md` F.X.*、F.I.*、§4.3 弹窗清单；`CONTRACT.md` C-22；`TEST.md` IO-01…IO-15 与 V-7.1…V-7.8；需求 v1.5 第 14、15、16 章。

**编写范围**：`src/core/io/{project,fields,text,csv}.ts`、`debug/debug-io-{project,text,csv}.ts`、`src/view/modals/{ExportModal,ImportPreviewModal,ImportErrorModal}.vue`、`src/render/renderer.ts`（离屏渲染入口）、打印视图组件、画布拖拽接入。

**验证**：三个 CLI 脚本往返一致全 `[OK]`（含 IO-11…IO-15 分组/跳过/隐藏函数用例）；肉眼 V-7.1…V-7.8。

**出口条件**：各格式导出后可重新导入、状态还原完整。

**本阶段不做**：主题与视觉统一、快捷键。

---

## 10. 阶段 8：面板、快捷键与样式

**目标**：面板收起与浮动入口、右缘触发区、快捷键、iOS 画风与亮暗双主题。

**干什么**：T8.1 面板状态与浮动入口 → T8.2 快捷键 → T8.3 iOS 画风、亮暗双主题与视觉统一。

**怎么干**

1. **面板状态**：`leftCollapsed` / `rightCollapsed` / `floatingEntryVisible` 纳入工程文件；左侧收起后画布占满全宽、出现单一浮动入口；右侧收起后画布右缘保留可点击触发区；两侧互不干扰；收起/展开一律走 `resizeViewport`。
2. **快捷键**：集中注册表——`Ctrl+Z`、`Ctrl+Shift+Z`、**单键 `N`**（新建函数）、`Delete`、`Tab`、`G`、`Esc`、`Ctrl+E`、`Ctrl+O`；**输入框聚焦时全部豁免**（判 `isEditableTarget`）；Esc 优先关弹窗其次取消选中。
   - **单键 `N` 而非 `Ctrl+N`**（裁定 C-24，偏离需求 13 原文）：`Ctrl+N` 在 Chrome / Edge 会开新窗口、`Alt+N` 会命中菜单访问键，只有裸键 `N` 无冲突；需求 13 的「九个快捷键」数量不变，只是第三个的修饰键形态改了。
   - **模态期间快捷键全失效**：拟合失败 / 锁定冲突弹窗打开时，除该弹窗自身按钮外不响应任何全局快捷键（含 Esc），防止「弹窗未关但已压栈」。
3. **视觉统一**：按 §UI 视觉规范落地 CSS 变量与 Tailwind 配置，统一圆角、阴影、动效、等宽数字；弹窗全部改用统一容器组件。

**看哪些文档**：本文 §UI 视觉规范；`ARCH.md` §8；`CONTRACT.md` C-17、C-24；`SPEC.md` §4、§5（22.7）、F.S.*；`TEST.md` V-8.1…V-8.7、V-1.5…V-1.7 复测；需求 v1.5 第 3、13、18 章。

**编写范围**：`src/stores/view.ts`（面板状态）、快捷键注册模块（含 `isEditableTarget` 与模态开关）、`src/styles/main.css`、`tailwind.config.js`、`src/view/modals/ModalBase.vue`（弹窗基础容器）、浮动入口与右缘触发区。

**验证**：肉眼 V-8.1…V-8.7（九个快捷键逐一触发、输入框豁免、模态期间快捷键失效、亮暗切换、函数颜色不变、弹窗圆角与动效、面板收起不变形复测）。

**出口条件**：快捷键全部生效、界面符合需求第 18 章与本文 §UI。

**本阶段不做**：性能优化（阶段 9）、示例工程与文档（阶段 10）。

---

## 11. 阶段 9：性能与稳定性

**目标**：达成需求第 19 章指标，异常兜底，四浏览器与触摸设备验证。

**干什么**：T9.1 渲染性能 → T9.2 稳定性与兼容。

**怎么干**

1. **性能**：拖动缩放期间降采样，停止 `IDLE_REFINE_MS = 150ms` 后补全精度重绘；曲线层与点层各自离屏 Canvas 缓存、只重绘脏层；所有 dirty 标记在单次 rAF 内合并；视口裁剪；200 函数场景允许降采样但交互不中断。
2. **指标**：首屏可交互 ≤ 1.5s；单函数重绘 ≤ 16ms；20 函数 + 500 点拖动缩放 ≥ 50 FPS。
3. **稳定性**：全局异常兜底（`F.R.13`），单个错误不中断页面；所有 `AppError` 都有对应提示形态。
4. **兼容**：Chrome、Edge、Firefox、Safari 逐项走总验收；触摸设备验证单指/双指。

**看哪些文档**：`ARCH.md` §7 渲染管线；`SPEC.md` §5（22.8）；`TEST.md` §7 全清单；需求 v1.5 第 19、22 章。

**编写范围**：渲染与 store 的性能改造（不新增业务功能）、全局错误边界、兼容性修正。

**验证**：浏览器性能面板人工测帧率与首屏；四浏览器矩阵；触摸设备实测。

**出口条件**：需求第 19 章指标达成、四浏览器通过。

**本阶段不做**：新功能。

---

## 12. 阶段 10：交付

**干什么**：T10.1 三个示例工程（一次函数、二次函数散点拟合、傅里叶拟合）→ T10.2 使用说明 → T10.3 部署上线。

**怎么干**

1. 示例工程用**真实导出链路**生成 `.ftrc`（保证与工程文件结构一致），放进 `public/samples/`。
2. `README.md` 覆盖全部功能、九个快捷键（`Ctrl+Z` / `Ctrl+Shift+Z` / `N` / `Delete` / `Tab` / `G` / `Esc` / `Ctrl+E` / `Ctrl+O`）、导入导出格式、部署方式，并注明「`N` 为裸键，偏离需求 13 原文」（裁定 C-24）。
3. 部署上线后人工走查需求 22 章总验收清单，并确认示例工程可导入。

**看哪些文档**：`SPEC.md` §5 总验收；`TEST.md` §7 全清单；需求 v1.5 第 21、22 章。

**编写范围**：`public/samples/*.ftrc`、`README.md`、部署配置收尾。

**出口条件**：三个示例工程、使用说明、上线。

---

## UI 视觉规范（iOS 画风，权威声明）

> 本节是 UI 视觉的**唯一真源**，裁定编号 `CONTRACT.md` C-17。需求 v1.5 第 18 章是底线，本节在其之上补充画风与主题细则；冲突时以需求 v1.5 为准并回到本节修正。

### 画风

- 采用 **iOS（Human Interface）观感**：大圆角、弥散浅阴影、半透明毛玻璃层、细分隔线、系统字体栈、克制的低饱和强调色。
- 界面主色低饱和，曲线区分色高饱和（需求 18.4），两者互不干扰。

### 主题（亮 / 暗两套）

- 提供**亮、暗两套主题**，**默认跟随系统偏好**，同时在工具栏提供**手动切换开关**（用户可随时改亮或改暗）。
- 实现：`tailwind.config.js` 设 `darkMode: 'class'`；初始 class 由 `matchMedia('(prefers-color-scheme: dark)')` 决定，用户手动切换后以用户选择为准。
- 说明：需求 18.7 原文只要求「随系统偏好自动切换」，本节**增加**了手动切换，属扩展（记录于 C-17）。

### 函数颜色不随主题变化（硬约束）

- **调色池色值在两套主题下完全一致**，`FunctionUnit.color` 与原始点颜色、曲线颜色、标注颜色均**不随主题改变**。
- 随主题变化的只有：界面背景、面板、卡片、文字、图标、坐标轴与网格、弹窗与浮窗。
- 需求 18.7 要求「曲线配色在两套主题下均保持可辨识」，本节进一步收紧为「颜色值本身不变」。

### 圆角、阴影与动效

| 元素 | 圆角 | 阴影 | 备注 |
|---|---|---|---|
| 弹窗 / sheet | `20px` | `0 24px 60px rgba(0,0,0,0.16)`（暗色 `0.24`） | 背景 `backdrop-filter: blur(20px) saturate(180%)`；遮罩亮色 `rgba(0,0,0,0.35)`、暗色 `rgba(0,0,0,0.55)` |
| 卡片 | `16px` | `0 8px 30px rgba(0,0,0,0.08)`（暗色 `0.32`） | 1px 细分隔线代替重边框 |
| 按钮 / 输入框 | `12px` | 无 | 主按钮强调色填充；次按钮半透明灰；按钮高 `44px`（触摸目标） |
| 坐标浮窗 | `14px` | `0 6px 20px rgba(0,0,0,0.10)` | 轻量，不遮挡曲线 |

- 动效：时长 **150–250ms**（需求 18.5），缓动统一 `cubic-bezier(0.32, 0.72, 0, 1)`（iOS spring 近似）；弹窗出现用「淡入 + 轻微上移 8px」，消失用「淡出」，禁止弹跳与旋转。
- 字体：系统字体栈；数字启用 `font-variant-numeric: tabular-nums`（需求 18.6）。
- 导出图片的背景（白 / 透明 / 深色）是**导出选项**，与界面主题无关（需求 14.1）。

### 落地位置

- `src/styles/main.css`：CSS 变量（亮/暗两套）+ 圆角/阴影/动效 token。
- `tailwind.config.js`：`darkMode: 'class'` + 变量映射。
- 弹窗统一走一个基础容器组件（`src/view/modals/ModalBase.vue`），禁止各弹窗各写一套圆角与动效。

### 验收

`TEST.md` §7 阶段 8 清单：V-8.4（亮暗切换）、V-8.5（动效时长与缓动）、V-8.6（弹窗圆角与毛玻璃）、V-8.7（切换主题后函数颜色逐值不变）。V-8.1…V-8.3 为快捷键相关（九个生效 / 输入框豁免 / 模态期间失效），不属本节范围但同在阶段 8 验收。

---

## 13. 阶段收尾与挂账

- 每阶段结束输出汇总表（`TASKS.md` 末节格式）：任务 | 文件 | 验证方式；并声明端到端链路是否已在某脚本中串通。
- 挂账项统一维护在 `TASKS.md` 的挂账清单（`H-n`），本文不另立编号。
- 裁定变更走 `CONTRACT.md` §10 变更管理，并按 §9 同步全部引用文档。
