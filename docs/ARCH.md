# ARCH.md — 架构设计（FuncTrace v1.0）

> 上游：`SPEC.md`（功能编号 F.x）、需求 v1.5 第 20 章（技术选型与架构）
> 下游：`API.md`（函数契约）、`DATA.md`（算法）、`TASKS.md`（模块拆分）
> 约束：`docs/AI开发通用约束条件.md`（debug 模式不开窗口、不依赖前端、统一 `debug-<模块名>`）

---

## 1. 架构总览

三个运行宿主，**同一份 `src/core/**` 代码**：

```
                 ┌───────────────────────────────────────┐
   浏览器        │  Vue 3 视图层  ←  Pinia 状态层          │
   (Vite 产物)   │      ↓ 纯函数调用                      │
                 │  src/core/**  （零 DOM、零 Vue 依赖）   │
                 └───────────────────┬───────────────────┘
                                     │ 同一份源码
   Node CLI      ┌───────────────────┴───────────────────┐
   (tsx)         │  debug/debug-<模块名>.ts   抽样点对照   │
                 └───────────────────────────────────────┘
```

- **无服务端、无后端**：`ARCH` 中的「前后端分工」= 「视图层 / 核心层 / CLI 验证层」三方分工。
- **核心层不依赖视图层**（需求 20 末段），因此可在 Node 下直跑验证。

---

## 2. 三方分工

| 层 | 职责 | 允许依赖 | 禁止 |
|---|---|---|---|
| **视图层** `src/view/**`、`src/render/**` | 面板、卡片、弹窗、快捷键、Canvas 绘制、PNG/打印/剪贴板、拖拽导入 | Vue、Pinia、core、DOM、Canvas | 自行实现拟合/排序/颜色分配/历史栈等业务算法（必须调 core） |
| **状态层** `src/stores/**` | 持有工程状态、调用 core、触发历史入栈 | Pinia、core | 直接操作 DOM / Canvas |
| **核心层** `src/core/**` | 拟合引擎、坐标映射、表达式解析、颜色池、历史栈、函数单元状态机、导入导出序列化与识别、标注避让几何 | 仅 TS 标准库；`core/expr/**` 额外允许 `mathjs` | DOM、`window`、Vue、Pinia、文件读写、`fetch`、随机数（需确定性） |
| **CLI 验证层** `debug/**` | 逐模块命令行验证脚本 | core、tsx | 修改 core、绕过 core 复制逻辑、依赖浏览器 |

依赖方向单向：`view → stores → core`，`debug → core`。core 内部允许 `core/x → core/appMeta`、`core/fit/* → core/fit/linalg`，其余跨子域引用需在方案中说明。

**显式例外（裁定 C-21）**：`core/geometry/boxes.ts`（T5.5）允许**只读**依赖 `core/expr` 求值与 `core/fit` 系数求值（`core/fit/evaluate.ts`），因为它要按表达式/系数采样求包围盒。其余 `core/geometry/**`（含 `computeAutoRange`）保持零跨子域依赖。

---

## 3. 目录结构

```
S:/Workspace/FuncTrace/
├─ index.html                      Vite 入口
├─ package.json                    { "type": "module", scripts: dev/build/preview/debug:* }
├─ tsconfig.json                   strict: true, noUncheckedIndexedAccess: true
├─ vite.config.ts                  base: './'（GitHub Pages 子路径）
├─ tailwind.config.js              darkMode: 'class'（默认跟随系统 + 手动切换）、主题变量
├─ postcss.config.js               tailwindcss + autoprefixer
├─ .gitignore
├─ .github/workflows/pages.yml     构建 + 部署 GitHub Pages
├─ README.md                       使用说明（阶段 10 交付）
├─ docs/                           需求 v1.5 + 本套设计文档
├─ public/
│   └─ samples/*.ftrc              三个示例工程（阶段 10）
├─ debug/                          CLI 验证脚本（每个模块一个）
│   ├─ debug-appmeta.ts
│   ├─ debug-viewport.ts
│   ├─ debug-ticks.ts
│   ├─ debug-sampling.ts
│   ├─ debug-fit-preprocess.ts
│   ├─ debug-fit-polynomial.ts
│   ├─ debug-fit-templates.ts
│   ├─ debug-fit-fourier.ts
│   ├─ debug-fit-inverse.ts
│   ├─ debug-fit-implicit.ts
│   ├─ debug-fit-multivariate.ts
│   ├─ debug-fit-complex.ts
│   ├─ debug-fit-rank.ts
│   ├─ debug-fit-evaluate.ts       系数求值六函数（T2.11）
│   ├─ debug-geometry-boxes.ts     内容包围盒（T5.5）
│   ├─ debug-expr.ts
│   ├─ debug-pick.ts
│   ├─ debug-function-unit.ts
│   ├─ debug-palette.ts
│   ├─ debug-history.ts
│   ├─ debug-io-project.ts
│   ├─ debug-io-text.ts
│   ├─ debug-io-csv.ts
│   └─ debug-labels.ts
└─ src/
   ├─ main.ts
   ├─ App.vue
   ├─ styles/main.css              Tailwind 指令 + 主题 CSS 变量
   ├─ core/
   │   ├─ appMeta.ts               跨模块冻结常量（唯一真源）
   │   ├─ errors.ts                AppError + ERROR_CODE
   │   ├─ geometry/
   │   │   ├─ viewport.ts          世界↔屏幕映射、resize 管线、computeAutoRange、BoundingBox（纯函数，T1.1）
   │   │   ├─ ticks.ts             1/2/5×10^k 主次刻度
   │   │   ├─ sampling.ts          曲线采样、间断检测、视口裁剪
   │   │   └─ boxes.ts             buildContentBoxes（T5.5；只读依赖 expr / fit.evaluate，契约 C-21）
   │   ├─ expr/
   │   │   ├─ parse.ts             math.js 包装、前缀剥离、符号白名单
   │   │   └─ evaluate.ts          批量求值、间断分段
   │   ├─ fit/
   │   │   ├─ types.ts             RawPoint / Candidate / FitMeta / FitOutcome
   │   │   ├─ preprocess.ts        去重、排序、四尺度 scaleX/Y/Z/W、cx/sx、kind 校验
   │   │   ├─ metrics.ts           R²、归一化 RMSE、最大残差
   │   │   ├─ linalg.ts            Householder QR、SVD（小规模）、LM
   │   │   ├─ polynomial.ts        常数/一次/二次/三次
   │   │   ├─ templates.ts         初等复合模板族
   │   │   ├─ fourier.ts
   │   │   ├─ inverse.ts
   │   │   ├─ implicit.ts          SVD 代数拟合 + 等值线采样
   │   │   ├─ multivariate.ts
   │   │   ├─ complex.ts
   │   │   ├─ evaluate.ts          系数求值六函数（T2.11，契约 C-16；渲染唯一入口）
   │   │   ├─ rank.ts              优先级排序与阈值筛选
   │   │   └─ index.ts             fitPoints() 主流程 + scaleFor()
   │   ├─ model/
   │   │   └─ functionUnit.ts      字段定义 + 5.5 状态机
   │   ├─ color/palette.ts         240 色生成 + 分配/释放
   │   ├─ history/stack.ts         双栈 + 补丁
   │   ├─ labels/placement.ts      标注避让几何
   │   ├─ pick/pick.ts             拾取判定（纯几何）
   │   └─ io/
   │       ├─ project.ts           .ftrc 序列化 / 校验 / 版本迁移
   │       ├─ fields.ts            导出模板与识别规则共用的字段定义
   │       ├─ text.ts              txt / md 导出与识别
   │       └─ csv.ts               CSV 导出与识别
   ├─ stores/
   │   ├─ project.ts               functions、activeFunctionId、colorPool
   │   ├─ view.ts                  view、panels、axisStyle、模式、工具
   │   └─ history.ts               撤销/重做入口（历史栈中间件）
   ├─ render/
   │   ├─ renderer.ts              图层调度、rAF 合并、离屏缓存
   │   ├─ layerAxes.ts             坐标轴 + 网格
   │   ├─ layerCurves.ts           表达式曲线 + 拟合曲线（含特殊曲线）
   │   ├─ layerPoints.ts           原始点（悬停/选中态）
   │   └─ layerLabels.ts           表达式标注
   └─ view/
      ├─ CanvasView.vue            画布容器 + 事件隔离层
      ├─ LeftPanel.vue             函数卡片面板
      ├─ FunctionCard.vue          单张卡片
      ├─ RightPanel.vue            工具栏
      ├─ FloatingEntry.vue         左侧收起后的浮动入口
      ├─ RightEdgeTrigger.vue      右侧收起后的右缘触发区
      ├─ CoordinatePopover.vue     坐标浮窗
      └─ modals/
         ├─ ModalBase.vue          弹窗统一容器（圆角 / 毛玻璃 / 动效，C-17）
         ├─ FitFailedModal.vue     三选一
         ├─ LockConflictModal.vue  二选一
         ├─ ImportPreviewModal.vue 预览确认
         ├─ ImportErrorModal.vue   损坏 / 版本过高 / 超限
         ├─ ConfirmModal.vue       删除函数、清空点集
         ├─ AxisSettingsModal.vue  坐标轴与网格全局设置
         ├─ ExportModal.vue        导出面板
         └─ HelpModal.vue          帮助
```

**工具链配置清单（骨架模块必须一次建齐，缺一即构建失败）**：`package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`postcss.config.js`、`tailwind.config.js`、`.gitignore`、`.github/workflows/pages.yml`。

---

## 4. 技术栈

| 层 | 选型 | 需求依据 | 备注 |
|---|---|---|---|
| 构建 | Vite 7.x | 20 | `base: './'` 支持 Pages 子路径 |
| 框架 | Vue 3.5 组合式 API | 20 | `<script setup lang="ts">` |
| 语言 | TypeScript 5.x，`strict` + `noUncheckedIndexedAccess` | 用户决策 | 禁止 `as any`、禁止 `!` 非空断言（除已判空后的收窄） |
| 表达式解析 | math.js 14.x | 20 | 仅 `core/expr/**` 依赖；Node 下可直跑 |
| 拟合计算 | 自研 | 20 | `core/fit/**`，零第三方数值库 |
| 绘图 | Canvas 2D | 20 | 分图层 + 离屏缓存 |
| 样式 | Tailwind CSS + 自建少量基础组件 | 20 | 见决策点 D-2 |
| 状态管理 | Pinia + 历史栈中间件 | 20 | |
| CLI 验证 | `tsx` 直跑 TS | 用户决策 | `npx tsx debug/debug-<模块名>.ts` |
| 部署 | GitHub Pages（GitHub Actions） | 1 / 20 | 纯静态 |
| 包管理 | pnpm | — | 与 Tauri 系项目习惯一致；npm 亦可，需在骨架阶段定死 |

### 架构决策点（需拍板）

| 编号 | 决策 | 选项 | 推荐 | 理由 |
|---|---|---|---|---|
| D-1 | core 是否允许依赖 math.js | A：仅 `core/expr/**` 依赖；B：core 全面禁用 | A | 表达式解析是唯一需要解析器的环节；拟合引擎保持零依赖，便于 Node 直跑与数值可控 |
| D-2 | Tailwind 版本 | A：v3.4 + postcss + tailwind.config.js；B：v4 + @tailwindcss/vite | A | 需支持 Safari；v3.4 兼容面更宽，配置文件显式可控 |
| D-3 | 拟合失败的「1%~5% 区间」处理 | 见 CONTRACT C-2 | 见 C-2 | 影响是否弹窗 |
| D-4 | 冗余自由度规则 | 见 CONTRACT C-1 | 见 C-1 | 影响是否被高阶插值抢占 |
| D-5 | 点 kind 混合策略 | 见 CONTRACT C-5 | 见 C-5 | 影响数据结构与导入 |

**拍板状态（2026-12-18）**：D-1、D-2 采纳推荐；D-3、D-4、D-5 分别随 `CONTRACT.md` 的 C-2、C-1、C-5 确定。后续改动走 `CONTRACT.md` §10 变更管理。

---

## 5. 数据流

### 5.1 打点 → 拟合 → 重绘（主链路）

```
Canvas 单击(打点模式)
  → view/CanvasView 换算屏幕→世界坐标 (core/geometry/viewport.screenToWorld)
  → stores/project.addPoint(fnId, point)
      ├─ core/model/functionUnit 状态机迁移（仅点集 / 共存 / 回落）
      ├─ core/fit/index.fitPoints(points, { lockType, fourierTerms, minRedundancy })
      │     └─ 返回 FitOutcome { ok | low | failed }
      ├─ 若 status = ok / low：
      │     ├─ applyFitOutcome 写回 fittedExpression / expressionSource / fitMeta
      │     └─ core/history 压一条 points 补丁（原子含点集 + 拟合三元组），清空重做栈
      └─ 若 status = failed（契约 C-19）：
            ├─ **不写回 unit、不压栈**；store 暂存 pending { before, afterPoints, outcome }
            └─ 打开 FitFailedModal（模态：遮罩拦截全部画布/面板/快捷键，不可 Esc / 点遮罩关闭）
                  → 用户三选一 → core/model/functionUnit.resolveFitFailed(pending, choice)
                        ├─ 'best'      → 新点集 + best 拟合（confidence='low'）  → **压栈**
                        ├─ {lockType}  → 新点集 + 重跑结果；仍 failed → { kind:'unresolved' } 重开弹窗 → **压栈**
                        └─ 'abandon'   → **新点集保留** + fittedExpression=null + fitMeta=null → **压栈**
                  （锁定冲突走 resolveLockConflict：'change-type' 压栈；'abandon' after===before **不压栈**）
  → stores/view 标记 dirty
  → render/renderer 在下一帧 rAF 合并重绘（曲线层 + 点层 + 标注层；拟合曲线经 core/fit/evaluate 求值）
  → 卡片信息区读取 fitMeta 刷新
```

**入栈纪律**：一次用户操作**只压一条补丁**。failed 分支下「触发失败的操作 + 选择结果」合并为一条 `points` 补丁，撤销一步回到操作前、重做一步到选择后（契约 C-19）。

### 5.2 表达式提交

```
卡片输入框提交
  → core/expr/parse.parseExpression(src)  → 失败则行内提示（F.R.1 / F.R.2），不写状态
  → stores/project.setManualExpression(fnId, normalizedSrc)
      ├─ 状态机：未拟合→仅手动 / 仅点集→共存 / 共存→共存（**不触发重新拟合**）
      └─ history 压栈
  → 重绘（渲染依据 = manualExpression）
```

### 5.3 视图变更（不入历史）

```
滚轮 / 拖拽 / 捏合 / 手动范围 / 视图锁定 / 网格开关 / 面板收起
  → stores/view 更新（不触碰 history）
  → 若画布尺寸变化：resize 管线（需求 3.5）
      1. 重算 canvas.width/height × devicePixelRatio
      2. core/geometry/viewport.recompute(canvasSize, dpr, viewRange)  ← 保证横纵单位长度等值
      3. 全层重绘
```

### 5.4 导入

```
选择文件 / 拖拽到画布
  → core/io/project.detectFormat(filename, text)
  → 按格式解析 → 校验（损坏 / 版本过高 / 超 200 条）
  → ImportPreviewModal 展示（函数数量、每张卡片表达式与点数）
  → 用户确认
      ├─ stores/project.replaceAll(units, colorPool, view, panels, axisStyle)
      ├─ history 压入**单条**操作（整工程 before/after 补丁）
      └─ 关闭弹窗；取消则不产生任何写入
```

### 5.5 撤销 / 重做

```
Ctrl+Z
  → stores/history.undo()
      ├─ core/history 撤销栈弹出补丁 P，压入重做栈
      └─ stores/project / stores/view 应用 P.before
  → 全层重绘（**不重新拟合**：拟合结果随补丁一起回退）
```

**补丁原子性（契约 C-20）**

- `points` 补丁原子含 `points` + `fittedExpression` + `fitMeta` + `expressionSource`，撤销直接回写快照、**不重算拟合**。
- `unitFields` 补丁的 `before`/`after` 是「只含本次真正变化字段」的 `Partial<UnitFields>`（含 `expressionSource`），手动改色时**原子携带 `colorPool`**（`null` = 本次未改池）。
- `unitList` 补丁为 `{ functions, colorPool }`；`colorPool` 撤销**必须同时回退 `assigned` / `nextIndex` / `customAssigned`**，不得只回退 `assigned`（否则撤销后颜色重复分配或错位）。

---

## 6. 状态模型（Pinia）

| Store | 持有状态 | 不持有 |
|---|---|---|
| `project` | `functions: FunctionUnit[]`（顺序即图层顺序）、`activeFunctionId`、`colorPool`、`pendingFit: PendingFit \| null`（failed / 锁定冲突待决快照，契约 C-19） | 视图、模式、弹窗 |
| `view` | `view {xMin,xMax,yMin,yMax,locked,gridVisible}`、`panels {leftCollapsed,rightCollapsed,floatingEntryVisible}`、`axisStyle`、`mode`、`tool`、`selectedPointId`、`popover` | 函数数据 |
| `history` | 撤销/重做栈引用、`canUndo`/`canRedo` | 业务数据 |

**历史栈中间件**：所有会改变 `project` 的 action 必须经 `stores/history.record(patch)`，补丁由 core 生成的 `before`/`after` 组成；`view` 的所有变更一律不记录（需求 12.2）。深度 100（`appMeta.LIMITS.HISTORY_DEPTH`）。

---

## 7. 渲染管线

| 机制 | 做法 | 需求 |
|---|---|---|
| 帧合并 | 所有 dirty 标记在单次 `requestAnimationFrame` 内合并为一次重绘 | 19 |
| 图层顺序 | 轴/网格 → 曲线 → 原始点 → 标注 → 浮动入口 → 弹窗（后两者为 DOM 层） | 3.4 |
| 缓存 | 曲线层与点层各自离屏 Canvas 缓存，视图未变时只重绘脏层 | 19 |
| 降采样 | 拖动/缩放期间降低采样密度，停止 150ms 后补全精度重绘 | 19 |
| 视口裁剪 | 仅对视口内区间采样；视口外线段不生成 | 19 / 7.9 |
| 200 函数场景 | 允许降采样渲染，交互不中断 | 19 |
| resize 管线 | 尺寸 → DPR → 映射 → 重绘，禁止只改宽高 | 3.5 |
| 拟合曲线求值 | 一律经 `core/fit/evaluate.ts` 六函数用 `coefficients` 求值，**禁止 `parseExpression(fittedExpression)`**、禁止视图层自行重算（契约 C-16） | 7.9 |
| 间断检测 | `m = max(median(有限 \|Δy\|), 1e-12)`；`NaN`/`±Infinity` 必断；`\|Δy\| > jumpFactor × m`（默认 4）断开（契约 C-23） | 19 |

---

## 8. 主题与样式

> 视觉真源：`STAGES.md` §UI 视觉规范（裁定 `CONTRACT.md` C-17）。本节只记架构层面的落点。

- **画风**：iOS 观感——大圆角（弹窗 20px / 卡片 16px / 按钮 12px）、弥散浅阴影、弹窗毛玻璃 `backdrop-filter: blur(20px) saturate(180%)`、低饱和强调色。
- **主题**：亮/暗两套；`tailwind.config.js` 设 `darkMode: 'class'`，初始 class 由 `matchMedia('(prefers-color-scheme: dark)')` 决定，工具栏提供手动切换开关（需求 18.7 的自动跟随 + 手动切换扩展）。
- **函数颜色不随主题变化**：调色池色值、曲线色、原始点色、标注色在两套主题下逐值相同；随主题变化的只有界面背景、面板、卡片、文字、坐标轴与网格、弹窗与浮窗。
- 主题变量集中定义在 `src/styles/main.css`（CSS 变量 + 圆角/阴影/动效 token）；弹窗统一走 `src/view/modals/ModalBase.vue`，禁止各弹窗各写一套圆角与动效。
- 动效时长 150–250ms、缓动统一 `cubic-bezier(0.32, 0.72, 0, 1)`（需求 18.5）；数字启用 `font-variant-numeric: tabular-nums`（需求 18.6）。
- 导出图片的背景（白 / 透明 / 深色）是导出选项，与界面主题无关（需求 14.1）。

---

## 9. 部署

- `vite.config.ts` 设 `base: './'`，产物可直接放在 GitHub Pages 任意子路径。
- `.github/workflows/pages.yml`：`pnpm install --frozen-lockfile` → `pnpm build` → `actions/upload-pages-artifact` → `actions/deploy-pages`。
- 纯静态，无服务端依赖（需求 1）。

---

## 10. 阶段划分（概览，细则见 TASKS.md）

| 阶段 | 主题 | 交付核心 | 主要验证方式 |
|---|---|---|---|
| 0 | 工程初始化 | 工具链 + 骨架 + `appMeta.ts` 冻结常量 + Pages 流水线 | CLI 打印常量 + 人工访问 Pages |
| 1 | 绘图内核 | viewport / ticks / sampling + 轴网格渲染 + 平移缩放 + resize 管线 | CLI 抽样点对照 + 肉眼验图 |
| 2 | 拟合引擎 | 十类候选 + 阈值 + 优先级 + 边界 | CLI 黄金样例抽样点对照 |
| 3 | 表达式 | parse / evaluate / 间断 / 标注避让 + 曲线渲染 | CLI + 肉眼验图 |
| 4 | 打点与模式隔离 | 拾取、事件隔离、点渲染、坐标浮窗、选中高亮 | CLI（拾取）+ 肉眼 |
| 5 | 函数单元与卡片 | 状态机、颜色池、卡片 UI、200 上限 | CLI（状态机/调色池）+ 肉眼 |
| 6 | 历史与擦除 | 双栈、入栈范围、橡皮擦/框选 | CLI（栈不变量）+ 肉眼 |
| 7 | 导入导出 | `.ftrc`/文本/MD/CSV/PNG/打印/剪贴板 + 预览确认 | CLI（往返一致）+ 肉眼 |
| 8 | 面板、快捷键与样式 | 收起/浮动入口/右缘触发区、快捷键、暗色 | 肉眼 |
| 9 | 性能与稳定性 | 降采样、缓存、异常兜底、四浏览器 | 人工测帧率 + 浏览器矩阵 |
| 10 | 交付 | 三个示例工程、使用说明、上线 | 人工走查总验收清单 |

阶段顺序与需求 21 章一致；每阶段内拆成可独立验收的模块，模块循环按 `CONTRACT.md` §2 执行。
