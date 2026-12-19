# TASKS.md — 阶段与任务拆分（FuncTrace v1.0）

> 上游：`SPEC.md`（功能编号）、`ARCH.md`（目录）、`API.md`（签名）、`DATA.md`（算法）、`TEST.md`（用例）
> 实施指南：`STAGES.md`（每个阶段干什么、怎么干、看哪些文档、编写范围、出口条件）
> 流程：每个任务走 `CONTRACT.md` §2 的 gated 循环（方案 → 批准 → 实施 → 【需要人工验证】停轮 → 核验 → 关闭）
> 编号：`T<阶段>.<序号>`；阶段顺序与需求 v1.5 第 21 章一致

---

## 阶段总览

| 阶段 | 主题 | 任务数 | 阶段出口条件 |
|---|---|---|---|
| 0 | 工程初始化 | 2 | 本地可运行、构建产物可用、`appMeta` 常量冻结、Pages 可访问 |
| 1 | 绘图内核 | 6 | 缩放拖拽顺滑、横纵比例恒定、面板切换不变形 |
| 2 | 拟合引擎 | 11 | 十类候选与排序全部通过黄金样例，结果稳定可复现；系数求值六函数可用 |
| 3 | 表达式绘图 | 3 | 复杂表达式正确成图并标注 |
| 4 | 打点与模式隔离 | 4 | 模式切换无串扰、拾取准确 |
| 5 | 函数单元与卡片 | 5 | 全部操作正确、状态迁移符合需求 5.5；内容包围盒可用 |
| 6 | 历史与擦除 | 3 | 任意序列可完整回退与前进 |
| 7 | 导入导出 | 6 | 各格式导出后可重新导入、状态还原完整 |
| 8 | 面板、快捷键与样式 | 3 | 快捷键全部生效、界面符合需求第 18 章与 `STAGES.md` §UI 视觉规范 |
| 9 | 性能与稳定性 | 2 | 需求第 19 章指标达成、四浏览器通过 |
| 10 | 交付 | 3 | 三个示例工程、使用说明、上线 |

**依赖关系**：阶段 1 依赖 0；阶段 2 依赖 0（可与 1 并行）；阶段 3 依赖 1、2；阶段 4 依赖 1、2、3；阶段 5 依赖 2、3、4；阶段 6 依赖 5；阶段 7 依赖 5、6；阶段 8 依赖 5、6、7；阶段 9 依赖全部；阶段 10 依赖全部。

**跨阶段强约束**：`T2.11`（`core/fit/evaluate.ts`）是阶段 3/4/5 的共同前置——`layerCurves`、`buildContentBoxes`（T5.5）与黄金样例抽样点对照一律调它（契约 C-16）；`T5.5`（`core/geometry/boxes.ts`）依赖阶段 3 的 `core/expr`，**不得提前到阶段 1**（契约 C-21）。

---

## 阶段 0：工程初始化

| 编号 | 任务 | 范围（文件） | 验收 |
|---|---|---|---|
| T0.1 | 工具链骨架 + 冻结常量 | `package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`postcss.config.js`、`tailwind.config.js`、`.gitignore`、**`.github/workflows/pages.yml`**、`src/main.ts`、`src/App.vue`、`src/styles/main.css`、`src/core/appMeta.ts`、`src/core/errors.ts`、`debug/debug-appmeta.ts` | `npx tsx debug/debug-appmeta.ts` 打印全部常量并断言冻结；`pnpm dev` 起得来、`pnpm build` 出 `dist`；`pages.yml` 存在且语法合法（`CONTRACT.md` §2.3 自检清单要求的工具链配置文件全部齐备，避免 T0.1 被自检误拦） |
| T0.2 | 部署流水线验证 | 复用 T0.1 已建的 `.github/workflows/pages.yml`（**本任务不新建文件**，只做推送验证与首次部署确认） | 推送后 GitHub Actions 跑通、GitHub Pages 可访问（人工访问确认）；`base: './'` 生效（子路径下资源不 404） |

**T0.1 特别要求**（骨架模块额外职责）：把跨模块共用的常量一次性定死进 `appMeta.ts`（`LIMITS`、`MODE`、`TOOL`、`EXPRESSION_SOURCE`、`POINT_KIND`、`FIT_TYPE`、`FIT_TYPE_PRIORITY`、`FIT_CONFIDENCE`、`FIT_THRESHOLDS`、`RENDER`），后续模块**只 import 不重复定义**。

---

## 阶段 1：绘图内核

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T1.1 | 坐标映射与 resize 管线 | `src/core/geometry/viewport.ts`（含 `BoundingBox` 与纯函数 `computeAutoRange`）、`debug/debug-viewport.ts` | T0.1 | `npx tsx debug/debug-viewport.ts`：VP-01…VP-08 全 `[OK]`。**本任务不含 `buildContentBoxes`**（其依赖 `core/expr` 与 `core/fit/evaluate`，落 T5.5，契约 C-21） |
| T1.2 | 刻度自适应 | `src/core/geometry/ticks.ts`、`debug/debug-ticks.ts` | T1.1 | `debug-ticks.ts`：TK-01…TK-03 全 `[OK]` |
| T1.3 | 曲线采样与间断 | `src/core/geometry/sampling.ts`、`debug/debug-sampling.ts` | T1.1 | `debug-sampling.ts`：SM-01…SM-05 全 `[OK]`（SM-05 为契约 C-23 间断判据） |
| T1.4 | 轴与网格渲染 | `src/render/renderer.ts`、`src/render/layerAxes.ts`、`src/view/CanvasView.vue`、`src/stores/view.ts` | T1.1、T1.2 | 肉眼 V-1.1、V-1.2、V-1.8 |
| T1.5 | 平移与缩放交互 | `src/view/CanvasView.vue`（鼠标 + 触摸） | T1.4 | 肉眼 V-1.3、V-1.4 |
| T1.6 | 面板切换 resize 管线接入 | `src/view/LeftPanel.vue`、`src/view/RightPanel.vue`（占位骨架）、`src/view/FloatingEntry.vue`、`src/view/RightEdgeTrigger.vue` | T1.4 | 肉眼 V-1.5、V-1.6、V-1.7 |

**阶段出口**：肉眼 V-1.1…V-1.9 全部通过（V-1.9 可推迟到 T1.4 之后的视图模块，但须在阶段 1 内完成手动范围与视图锁定）。

---

## 阶段 2：拟合引擎

> 需求 21 阶段 2 原文：先独立完成算法、阈值与优先级排序，接口化封装，附带测试用例集，**再接入交互**。本阶段不碰任何 UI。

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T2.1 | 类型 + 预处理 + 指标 | `src/core/fit/types.ts`、`preprocess.ts`、`metrics.ts`、`debug/debug-fit-preprocess.ts` | T0.1 | `debug-fit-preprocess.ts`：B-02c（四尺度与 `scaleFor`）、B-03、B-04、B-05、B-06 + 随机自洽 |
| T2.2 | 数值工具 | `src/core/fit/linalg.ts`（QR / SVD / LM） | T2.1 | 并入各 solver 脚本验证；单测 `singular` 与 `not-converged` 分支 |
| T2.3 | 多项式（常数/一次/二次/三次） | `src/core/fit/polynomial.ts`、`debug/debug-fit-polynomial.ts` | T2.2 | G-01…G-04 抽样点全 `[OK]`；B-01、B-02、B-09、B-07e（多项式豁免） |
| T2.4 | 初等复合模板族 | `src/core/fit/templates.ts`、`debug/debug-fit-templates.ts` | T2.2 | G-05 抽样点全 `[OK]`；定义域违约、LM 不收敛用例 |
| T2.5 | 傅里叶 | `src/core/fit/fourier.ts`、`debug/debug-fit-fourier.ts` | T2.2 | G-06 抽样点全 `[OK]`；B-10（写死 `n=5`）、B-12（写死 `n=5`） |
| T2.6 | 反函数 | `src/core/fit/inverse.ts`、`debug/debug-fit-inverse.ts` | T2.3、T2.4 | G-07 抽样点全 `[OK]`（**断言 `ctx.scale === scaleX === 20`**）；B-11（`not-monotonic`）、B-02b（`y-range-zero`）、B-07c（`redundant` 随 `minRedundancy` 变化） |
| T2.7 | 隐函数 + 等值线 | `src/core/fit/implicit.ts`、`debug/debug-fit-implicit.ts` | T2.2 | G-08 系数余弦相似度 + 抽样点代数残差 + 等值线距离 |
| T2.8 | 多元 | `src/core/fit/multivariate.ts`、`debug/debug-fit-multivariate.ts` | T2.2 | G-09 抽样点全 `[OK]`（`scale === scaleZ === 9`）；`no-third-dimension` 断言 |
| T2.9 | 复变 | `src/core/fit/complex.ts`、`debug/debug-fit-complex.ts` | T2.2 | G-10 抽样点全 `[OK]`（`scale === scaleW === 2`）；`not-complex` 断言 |
| T2.10 | 排序与主流程 | `src/core/fit/rank.ts`、`src/core/fit/index.ts`（含 `scaleFor`）、`debug/debug-fit-rank.ts` | T2.3–T2.9 | B-07a、B-07b、B-07c、B-07d、B-07e、B-07f、B-07g、B-08、B-11b、B-11c、B-12b、B-13、B-14 + 随机排序自洽；`fitPoints` 端到端示例 A/B/C |
| T2.11 | 系数求值入口 | `src/core/fit/evaluate.ts`（六函数）、`debug/debug-fit-evaluate.ts` | T2.3–T2.9 | 六函数与「直接用 `coefficients` 手算」差 ≤ ε；与 `parseExpression(meta.expression)` 的差 > ε（证明截断误差存在）；全部不抛错、非法定义域返回 `NaN` |

**阶段出口**：十类候选全部产出 `CandidateRecord`；黄金样例 G-01…G-10 抽样点全部匹配；同输入重复运行结果逐字节一致（可复现）；`core/fit/evaluate.ts` 六函数可用（阶段 3/4/5 的共同前置，契约 C-16）。

---

## 阶段 3：表达式绘图

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T3.1 | 解析与求值 | `src/core/expr/parse.ts`、`evaluate.ts`、`debug/debug-expr.ts` | T0.1、T1.3 | `debug-expr.ts`：EX-01…EX-08 全 `[OK]`（EX-08 为契约 C-23 的 `normalized` 只 trim 断言） |
| T3.2 | 曲线渲染层 | `src/render/layerCurves.ts`（含间断、视口裁剪、降采样入口；**拟合曲线一律调 `core/fit/evaluate` 六函数**） | T1.3、T2.11、T3.1 | 肉眼 V-3.1、V-3.2、V-3.3、V-3.4 |
| T3.3 | 标注与避让 | `src/core/labels/placement.ts`（含 `computeLabelFontSize`）、`debug/debug-labels.ts`、`src/render/layerLabels.ts` | T3.2 | `debug-labels.ts` 矩形不相交断言 + `computeLabelFontSize` clamp 断言；肉眼 V-3.5、V-3.6、V-3.7 |

---

## 阶段 4：打点与模式隔离

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T4.1 | 拾取判定 | `src/core/pick/pick.ts`、`debug/debug-pick.ts` | T1.1、T3.2 | `debug-pick.ts`：PK-01…PK-05 全 `[OK]` |
| T4.2 | 模式隔离事件层 | `src/view/CanvasView.vue`（浏览/打点双绑定、触摸互斥） | T4.1 | 肉眼 V-4.1、V-4.2、V-4.8 |
| T4.3 | 原始点渲染与状态 | `src/render/layerPoints.ts`、悬停/选中态 | T4.2 | 肉眼 V-4.3、V-4.4、V-4.5 |
| T4.4 | 落点触发拟合闭环 | `src/stores/project.ts`、`src/view/CoordinatePopover.vue` | T2.10、T4.3 | 肉眼 V-4.1（曲线同步出现）、卡片指标刷新 |

---

## 阶段 5：函数单元与卡片

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T5.1 | 函数单元与状态机 | `src/core/model/functionUnit.ts`（含 `PendingFit` / `resolveFitFailed` / `resolveLockConflict`）、`debug/debug-function-unit.ts` | T2.10 | `debug-function-unit.ts`：S-01…S-17 全 `[OK]`（S-13…S-17 为契约 C-19 的五个写回分支） |
| T5.2 | 颜色池 | `src/core/color/palette.ts`、`debug/debug-palette.ts` | T0.1 | `debug-palette.ts`：PAL-01…PAL-07 全 `[OK]` |
| T5.3 | 卡片 UI | `src/view/FunctionCard.vue`、`src/view/LeftPanel.vue`、颜色/透明度/锁定/显隐/删除/复制/排序 | T5.1、T5.2 | 肉眼 V-5.1…V-5.5、V-5.8（低可信度徽标） |
| T5.4 | 200 上限与失败弹窗 | `src/stores/project.ts`（含 `pendingFit` 暂存与合并补丁压栈）、`src/view/modals/FitFailedModal.vue`、`LockConflictModal.vue`（**模态不可 Esc / 点遮罩关闭**）、`ConfirmModal.vue` | T5.3 | 肉眼 V-5.6、V-5.7、V-5.9 |
| T5.5 | 内容包围盒 | `src/core/geometry/boxes.ts`（`buildContentBoxes`）、`debug/debug-geometry-boxes.ts` | T1.1、T2.11、T3.1、T5.1 | `debug-geometry-boxes.ts`：DATA.md §12 六条取盒规则逐条 `[OK]`；`computeAutoRange` 仍为纯函数（未被污染）；不可见单元不贡献包围盒 |

**T5.5 阶段依赖说明（契约 C-21）**：本文件**必须**落在阶段 5，不得提前到 T1.1——它只读依赖 `core/expr` 求值与 `core/fit/evaluate` 系数求值（ARCH §2 显式例外），而 `core/expr` 阶段 3 才有。

---

## 阶段 6：历史与擦除

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T6.1 | 双栈内核 | `src/core/history/stack.ts`（补丁结构按契约 C-20：`unitFields` / `points` 三元组 / `unitList` 含 `colorPool`）、`debug/debug-history.ts` | T0.1 | `debug-history.ts`：HIS-01…HIS-09 + 随机自洽 |
| T6.2 | 入栈范围接入 | `src/stores/history.ts`、各 action 改造（**新建/删除/复制/手动改色必须携带 `colorPool`；failed 选择后合并为一条补丁**） | T5.3、T5.4、T6.1 | 肉眼 V-6.1、V-6.2、V-6.3；撤销后颜色池三项（`assigned`/`nextIndex`/`customAssigned`）全回退 |
| T6.3 | 三种删点方式 | 橡皮擦、框选、单击删除（`src/view/CanvasView.vue`） | T6.2、T4.3 | 肉眼 V-4.6、V-4.7、V-6.4 |

---

## 阶段 7：导入导出

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T7.1 | 工程文件 | `src/core/io/project.ts`、`debug/debug-io-project.ts` | T5.1、T5.2 | `debug-io-project.ts`：IO-01、IO-05…IO-08 |
| T7.2 | 文本与 Markdown | `src/core/io/fields.ts`、`text.ts`（含契约 C-22 五条分组规则）、`debug/debug-io-text.ts` | T7.1 | `debug-io-text.ts`：IO-02、IO-03、IO-09、IO-10、**IO-11…IO-15（分组规则逐条）** |
| T7.3 | CSV | `src/core/io/csv.ts`、`debug/debug-io-csv.ts` | T7.1 | `debug-io-csv.ts`：IO-04 |
| T7.4 | 图片导出 | `src/view/modals/ExportModal.vue`、`src/render/renderer.ts`（离屏渲染） | T1.4、T3.3 | 肉眼 V-7.1 |
| T7.5 | 打印视图与剪贴板 | 打印视图组件、剪贴板写入 | T7.2、T7.4 | 肉眼 V-7.3、V-7.8 |
| T7.6 | 导入预览与拖拽 | `src/view/modals/ImportPreviewModal.vue`、`ImportErrorModal.vue`、画布拖拽 | T7.1–T7.3、T6.2 | 肉眼 V-7.2、V-7.4、V-7.5、V-7.6、V-7.7 |

---

## 阶段 8：面板、快捷键与样式

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T8.1 | 面板状态与浮动入口 | `src/stores/view.ts`、面板状态纳入工程文件 | T1.6、T7.1 | 导出再导入后 `panels` 一致；肉眼 V-1.5…V-1.7 复测 |
| T8.2 | 快捷键 | 全局键盘监听（输入框聚焦时豁免；**新建函数用单键 `N`**，契约 C-24；`FitFailedModal` / `LockConflictModal` 打开期间全部快捷键失效，契约 C-19） | T6.2、T5.4 | 肉眼 V-8.1、V-8.2、V-8.3 |
| T8.3 | iOS 画风、亮暗双主题与视觉统一 | `src/styles/main.css`、Tailwind 配置、`src/view/modals/ModalBase.vue`、圆角/阴影/毛玻璃/动效/等宽数字 | T8.1 | 肉眼 V-8.4、V-8.5、V-8.6、V-8.7 |

---

## 阶段 9：性能与稳定性

| 编号 | 任务 | 范围 | 依赖 | 验收 |
|---|---|---|---|---|
| T9.1 | 渲染性能 | 降采样、离屏缓存、rAF 合并、视口裁剪、200 函数降级 | 全部渲染模块 | 20 函数 + 500 点拖动缩放 ≥ 50 FPS；单函数重绘 ≤ 16ms；首屏 ≤ 1.5s（人工用浏览器性能面板测） |
| T9.2 | 稳定性与兼容 | 全局异常兜底、四浏览器与触摸设备 | 全部 | 异常场景均有提示且不崩溃；Chrome、Edge、Firefox、Safari 通过 |

---

## 阶段 10：交付

| 编号 | 任务 | 范围 | 验收 |
|---|---|---|---|
| T10.1 | 三个示例工程 | `public/samples/*.ftrc`（一次函数、二次函数散点拟合、傅里叶拟合） | 导入后曲线与指标符合预期 |
| T10.2 | 使用说明 | `README.md` | 覆盖全部功能与快捷键 |
| T10.3 | 部署上线 | GitHub Pages | 线上可访问，示例工程可导入 |

---

## 阶段收尾汇总（每阶段结束时输出）

```
阶段 N 完成
| 任务 | 文件 | 验证方式 |
| T1.1 | src/core/geometry/viewport.ts, debug/debug-viewport.ts | npx tsx debug/debug-viewport.ts |
| T1.2 | src/core/geometry/ticks.ts, debug/debug-ticks.ts | npx tsx debug/debug-ticks.ts |
...
端到端链路是否已串通：<是/否，脚本名>
挂账：<清单>
```

---

## 挂账清单（初始，随开发更新）

| 编号 | 事项 | 计划处理阶段 |
|---|---|---|
| H-1 | 隐函数阶数是否放宽到 3（二元三次多项式 10 系数） | v1.0 不做；需求 7.2 只要求低阶 |
| H-2 | 采样自适应加密（密集变化处） | v1.0 不做；先看 V-3.x 肉眼结果 |
| H-3 | `math.js` 打包体积优化（按需引入） | 阶段 9 性能 |
| H-4 | 表达式编辑器的语法高亮与自动补全 | v1.0 不做 |
| H-5 | 反函数在自动模式下几乎不胜出的体验问题 | 阶段 5 卡片上给出「锁定类型」引导文案 |
| H-6 | 隐函数参数数口径不一致：`DATA.md` §4.5 表头写「参数数 5」，但模型列出 `a0…a5` 共 6 个系数；`TEST.md` G-08 断言 `paramCount=5` | **T2.7 落实现前必须定死**（本次文档修订未在批准范围内，未改动）；定死后同步 `DATA.md` §4.5、`API.md` §2、`TEST.md` G-08 |
| H-7 (已关闭)| `SPEC.md` F.H.4 标题写「入栈范围（15 项）」，实际列举 14 项 | 阶段 6 落实现前核对需求 12.2 原文逐项数清，定死数字（本次未改动） |
| H-8 | `pages.yml` 钉 pnpm 9，本地工具链为 pnpm 12 且新增 `pnpm-workspace.yaml`（`allowBuilds` 审批 esbuild 构建脚本，pnpm 9 不识别该字段）——CI 上依赖安装行为可能与本地不一致 | **T0.2 推送前处理**：确认 pnpm 9 下 esbuild 可用，或把 `pages.yml` 的 pnpm 版本升到 12 |
| H-9 | `STAGES.md` §3 写 `createViewport(size, range)`，与 `API.md` §3.1 签名及示例 `createViewport(range, size)` 冲突；已按 API.md 实施（T1.1） | 下次文档一致性修订轮统一 STAGES 文本 |
| H-10 | `scaleFor` 按 T2.1 验收（B-02c）落在 `core/fit/preprocess.ts`，而 `API.md` §5.1 将其记于 `index.ts`（T2.10） | T2.10 实施时 `index.ts` 必须 re-export，不得重复定义 |
| H-11 | `computeMetrics` 自定口径：空残差返回 `exact`/`nrmse=0`；`confidence` 可为 `null`（= nRMSE > 5% 淘汰） | T2.3 起各 solver 接指标时需处理 `null` → `skipReason='residual-over-threshold'` |
| H-12 | `generateTicks` 为满足 TK-03 精确计数（次刻度数 = 主刻度数 × minorPerMajor），次刻度不按视口裁剪，端点附近可略越界 | T1.4 `layerAxes` 渲染时需自行对次刻度做视口裁剪 |
| H-13 | `sampleCurve` 采样点数 = `maxSegments + 1`（fn 恰被调用 maxSegments+1 次） | T3.2 拖动/停止两档 `maxSegments` 取值按此口径估算求值开销 |
| H-14 | 骨架新增 `src/env.d.ts`（`*.vue` 模块声明 shim），不在 `ARCH.md` §3 目录清单 | 下次文档修订轮补记；自 T1.4 起所有含 `.vue` 的任务依赖它 |

（挂账编号 `H-n` 与 `ARCH.md` 的架构决策点 `D-n`、`CONTRACT.md` 的裁定 `C-n` 分属不同命名空间，不得混用。）
