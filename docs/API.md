# API.md — 模块接口契约（FuncTrace v1.0）

> 上游：`ARCH.md`（分层与目录）、`SPEC.md`（功能编号）
> 下游：`DATA.md`（类型字段语义与算法）、`TEST.md`（用例）、`TASKS.md`
>
> **本项目无服务端、无 HTTP 接口。** 本文的「接口」= `src/core/**` 对外导出的函数契约；「请求/响应」= 入参/返回值示例；「错误码」= `ERROR_CODE` 冻结枚举。

---

## 1. 通用约定

| 项 | 约定 |
|---|---|
| 语言 | TypeScript `strict`，禁止 `as any`、禁止未判空的 `!` |
| 纯度 | core 函数不读文件、不碰 DOM、不用随机数、不依赖当前时间（时间由调用方传入） |
| 确定性 | 相同输入必须得到逐字节相同的输出（排序有全序 tie-break，见 DATA.md §6.3） |
| 错误 | 业务失败抛 `AppError`（含 `code`）；拟合「无解」不是错误，走 `FitOutcome.status` |
| 入参防御顺序 | 先类型 → 再空/长度 → 最后值域；顺序固定以保证错误类型可断言 |
| 不可变 | core 导出函数不修改入参；返回新对象；需要冻结的快照用 `Object.freeze`（嵌套层单独冻结） |
| 数值校验 | 整数用 `Number.isInteger`；坐标用 `Number.isFinite` |
| 单位 | 世界坐标 = 数学坐标；屏幕坐标 = CSS 像素（未乘 DPR）；`dpr` 由 viewport 持有 |

### 1.1 错误类型

```ts
// src/core/errors.ts
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly detail?: Readonly<Record<string, unknown>>;
  constructor(code: ErrorCode, message: string, detail?: Record<string, unknown>);
}
```

- **参数非法 / 数据非法** → `AppError`（`code` 为 `ERROR_CODE` 之一）
- **编程错误**（不可能发生的分支）→ 普通 `Error`
- 视图层统一 `try/catch` 后按 §6 文案表映射提示，禁止让异常冒泡到页面（需求 17 末段）

### 1.2 appMeta 冻结常量（唯一真源，值写死）

```ts
// src/core/appMeta.ts
export const APP_VERSION = '1.0.0';
export const SCHEMA_VERSION = 1;

export const LIMITS = Object.freeze({
  MAX_FUNCTIONS: 200,
  HISTORY_DEPTH: 100,
  PALETTE_SIZE: 240,
  POLY_MAX_ORDER: 3,
  FOURIER_MIN_TERMS: 1,
  FOURIER_MAX_TERMS: 8,
  OPACITY_MIN: 0,
  OPACITY_MAX: 1,
  RGB_MIN: 0,
  RGB_MAX: 255,
});

export const MODE = Object.freeze({ BROWSE: 'browse', PLOT: 'plot' });
export const TOOL = Object.freeze({ NONE: 'none', ERASER: 'eraser', BOX_SELECT: 'boxSelect' });
export const EXPRESSION_SOURCE = Object.freeze({ MANUAL: 'manual', FITTED: 'fitted', NONE: 'none' });
export const POINT_KIND = Object.freeze({ REAL2: 'real2', REAL3: 'real3', COMPLEX: 'complex' });

export const FIT_TYPE = Object.freeze({
  CONSTANT: 'constant', LINEAR: 'linear', QUADRATIC: 'quadratic', CUBIC: 'cubic',
  ELEMENTARY: 'elementary', INVERSE: 'inverse', IMPLICIT: 'implicit',
  FOURIER: 'fourier', MULTIVARIATE: 'multivariate', COMPLEX: 'complex',
});

/** 需求 7.4 优先级，索引越小优先级越高 */
export const FIT_TYPE_PRIORITY: readonly FitType[] = Object.freeze([
  'constant', 'linear', 'quadratic', 'cubic', 'elementary',
  'inverse', 'implicit', 'fourier', 'multivariate', 'complex',
]);

export const FIT_CONFIDENCE = Object.freeze({ EXACT: 'exact', ACCEPTED: 'accepted', LOW: 'low' });

export const FIT_THRESHOLDS = Object.freeze({
  EPSILON_SCALE: 1e-6,     // ε = EPSILON_SCALE × S
  ACCEPT_NRMSE: 0.01,      // 归一化 RMSE ≤ 1% → 接受
  FAIL_NRMSE: 0.05,        // 全部候选 > 5% → 拟合失败（弹窗三选一）
  REDUNDANCY_MIN: 1,       // 冗余自由度下限的**默认值**，可被 FitOptions.minRedundancy 覆盖；**仅作用于非多项式候选**，常数/一次/二次/三次恒豁免，见 CONTRACT C-1
  LM_MAX_ITER: 50,
  LM_TOL: 1e-10,
});

export const RENDER = Object.freeze({
  POINT_DIAMETER: 8,
  POINT_STROKE: 1.5,
  PICK_TOLERANCE: 8,
  AUTO_MARGIN: 0.10,
  DEFAULT_RANGE: 10,
  LABEL_FONT_MIN: 10,
  LABEL_FONT_MAX: 14,
  ANIM_MS_MIN: 150,
  ANIM_MS_MAX: 250,
  IDLE_REFINE_MS: 150,
});
```

**哨兵规则**：跨模块判断一律 `import` 后与导入值比较，禁止在业务代码里写 `=== null` / `=== 'constant'` 之类字面量。

---

## 2. 核心类型总表（字段语义见 DATA.md）

```ts
type FitType = 'constant'|'linear'|'quadratic'|'cubic'|'elementary'|'inverse'|'implicit'|'fourier'|'multivariate'|'complex';
type PointKind = 'real2'|'real3'|'complex';
type ExpressionSource = 'manual'|'fitted'|'none';
type FitConfidence = 'exact'|'accepted'|'low';

interface RawPoint {
  id: string;
  kind: PointKind;
  x: number; y: number;               // real2 / real3：数学坐标；complex：z 的实部/虚部
  z?: number;                         // 仅 real3
  wRe?: number; wIm?: number;         // 仅 complex
}

interface Coefficient { name: string; value: number }

interface FitMeta {
  type: FitType;
  order: number | null;               // 多项式阶数 / 隐函数阶数 / 多元阶数
  terms: number | null;               // 傅里叶项数 K
  template: string | null;            // 初等复合模板名
  coefficients: readonly Coefficient[];
  r2: number;
  nrmse: number;
  maxResidual: number;
  domain: Domain;
  expression: string;                 // fittedExpression 的规范式
  notes: readonly string[];
  confidence: FitConfidence;
  pointCount: number;
  scale: number;                      // 本次求解的 ctx.scale = scaleFor(type, p)，契约 C-18
  epsilon: number;                    // 本次求解的 ctx.epsilon = EPSILON_SCALE × scale
}

interface Domain { xMin: number | null; xMax: number | null; yMin: number | null; yMax: number | null }

interface Preprocessed {
  points: readonly RawPoint[];        // 已过滤、去重、排序
  n: number;
  kind: PointKind;
  scaleX: number;                     // max(1, max|x|)
  scaleY: number;                     // max(1, max|y|)
  scaleZ: number;                     // max(1, max|z|)；非 real3 时为 1
  scaleW: number;                     // max(1, max(|wRe|, |wIm|))；非 complex 时为 1
  xMin: number; xMax: number; xRange: number;
  yMin: number; yMax: number; yRange: number;
  cx: number;                         // x 均值（多项式归一化用，与 scaleX 无关）
  sx: number;                         // max|x − cx|（多项式归一化用；xRange = 0 时为 0）
  dropped: readonly { id: string; reason: 'non-finite' }[];
  duplicates: readonly string[];      // 被判重复而丢弃的 id
}

interface CandidateRecord {
  key: string;                        // 稳定唯一键，用于确定性 tie-break
  type: FitType;
  order: number | null;
  terms: number | null;
  template: string | null;
  paramCount: number;
  applicable: boolean;
  skipReason: SkipReason | null;
  nrmse: number | null;
  maxResidual: number | null;
  r2: number | null;
  confidence: FitConfidence | null;
  redundant: boolean;                 // 冗余自由度是否不足；常数/一次/二次/三次恒 false（契约 C-1）
  coefficients: readonly Coefficient[];
  expression: string | null;
  domain: Domain | null;
  notes: readonly string[];
  scale: number;                      // 本候选求解所用的 ctx.scale（契约 C-18）
  epsilon: number;                    // 本候选求解所用的 ctx.epsilon
}

type SkipReason =
  | 'points-insufficient' | 'x-range-zero' | 'y-range-zero' | 'no-third-dimension' | 'not-complex'
  | 'singular' | 'not-converged' | 'domain-violated' | 'not-monotonic'
  | 'degenerate' | 'residual-over-threshold';

type FailReason = 'empty-points' | 'all-over-threshold' | 'lock-unsatisfiable';

type FitOutcome =
  | { status: 'ok'; meta: FitMeta; candidates: readonly CandidateRecord[] }
  | { status: 'low'; meta: FitMeta; candidates: readonly CandidateRecord[] }
  | { status: 'failed'; best: CandidateRecord | null; candidates: readonly CandidateRecord[]; reason: FailReason };
```

---

## 3. 几何内核 `core/geometry`

### 3.1 viewport

```ts
interface ViewRange { xMin: number; xMax: number; yMin: number; yMax: number }
interface CanvasSize { width: number; height: number; dpr: number }
interface Viewport {
  range: ViewRange;   // 实际视口范围（已等比扩展）
  size: CanvasSize;
  scale: number;      // 每数学单位的 CSS 像素数（横纵共用，保证等值）
  originX: number;    // 世界 x=0 在屏幕上的 CSS 像素 x
  originY: number;
}

function createViewport(range: ViewRange, size: CanvasSize): Viewport;
function worldToScreen(vp: Viewport, x: number, y: number): { sx: number; sy: number };
function screenToWorld(vp: Viewport, sx: number, sy: number): { x: number; y: number };
function resizeViewport(vp: Viewport, size: CanvasSize): Viewport;      // 需求 3.5 管线第 2 步
function zoomAt(vp: Viewport, sx: number, sy: number, factor: number): Viewport; // 锚点缩放
function panBy(vp: Viewport, dxPx: number, dyPx: number): Viewport;
function fitRangeToCanvas(range: ViewRange, size: CanvasSize): ViewRange;        // 契约 C-6
function computeAutoRange(boxes: readonly BoundingBox[]): ViewRange;             // 纯函数：并集 + 10% 留白 + 回落（T1.1）

interface BoundingBox { xMin: number; xMax: number; yMin: number; yMax: number }
```

`BoundingBox` 定义在 `core/geometry/viewport.ts`（契约 C-21）；`computeAutoRange` 是**纯函数**，不依赖任何求值能力。

**示例**

```jsonc
// 请求
createViewport({ "xMin": -10, "xMax": 10, "yMin": -10, "yMax": 10 }, { "width": 800, "height": 600, "dpr": 2 })
// 响应（scale = min(800/20, 600/20) = 30，中心对齐）
{ "range": { "xMin": -13.3333, "xMax": 13.3333, "yMin": -10, "yMax": 10 },
  "size": { "width": 800, "height": 600, "dpr": 2 },
  "scale": 30, "originX": 400, "originY": 300 }

// 往返一致性（debug 抽样点）
worldToScreen(vp, 3, -2)  → { "sx": 490, "sy": 360 }
screenToWorld(vp, 490, 360) → { "x": 3, "y": -2 }
```

**错误**：`size.width <= 0 || size.height <= 0 || dpr <= 0` → `AppError(ERROR_CODE.RANGE_INVALID)`；`range.xMin >= range.xMax` 同上。

### 3.2 ticks

```ts
interface Tick { value: number; label: string; major: boolean }
function niceStep(span: number, targetCount: number): number;      // 1/2/5 × 10^k
function generateTicks(vp: Viewport, opts: { majorTarget: number; minorPerMajor: number; labelDigits: number }): { major: Tick[]; minor: Tick[] };
```

**示例**：`niceStep(20, 10) → 2`；`niceStep(0.037, 5) → 0.005`；`niceStep(4800, 8) → 500`。

### 3.3 sampling

```ts
interface CurveSegment { x0: number; y0: number; x1: number; y1: number }
function sampleCurve(fn: (x: number) => number, range: { xMin: number; xMax: number }, opts: {
  maxSegments: number;         // 拖动期间用小值，停止后用大值
  jumpFactor?: number;         // 间断判定阈值倍数，默认 4
}): CurveSegment[];             // 间断处断开，不连线
```

**约定**：`fn` 返回 `NaN`/`±Infinity` 处必须断开；间断判据 `m = max(median(有限 |Δy_i|), 1e-12)`，`|Δy_i| > jumpFactor × m`（`jumpFactor` 默认 4）判为间断（契约 C-23）。

### 3.4 包围盒 `core/geometry/boxes`（T5.5）

```ts
interface BoundingBox { xMin: number; xMax: number; yMin: number; yMax: number }   // 定义在 core/geometry/viewport.ts

function buildContentBoxes(units: readonly FunctionUnit[], view: ViewRange): readonly BoundingBox[];

interface BoundingBox { xMin: number; xMax: number; yMin: number; yMax: number }
```

**约定（契约 C-21）**：本文件落在 **T5.5**（阶段 5），因为它需要 `core/expr` 求值与 `core/fit` 系数求值（ARCH §2 的显式例外）；`computeAutoRange` 留在 T1.1 且保持纯函数。六条取盒规则见 DATA.md §12；不可见单元不贡献包围盒。

---

## 4. 表达式 `core/expr`

```ts
interface ParsedExpression {
  source: string;                 // 用户原始输入
  normalized: string;             // 剥离前缀后的规范式，见下方定义（契约 C-23）
  variables: readonly string[];   // 实际用到的变量
  evaluate(vars: Readonly<Record<string, number>>): number; // 非法值返回 NaN，不抛错
}
function parseExpression(src: string, allowedVariables: readonly string[]): ParsedExpression;
```

**`normalized` 定义（契约 C-23，写死）**：剥离可选前缀（`y =` / `f(x) =` / `z =` / `w =`，大小写不敏感，允许前后空白）后，**只做首尾 `trim`**；**不做 math.js 规范化**（不重排项序、不补乘号、不改大小写、不化简）。因此 `parseExpression('Y =  2X + 1 ').normalized === '2X + 1'`，原样保留用户写法。

**示例**

```jsonc
// 请求
parseExpression('y = x^2 + 1', ['x'])
// 响应
{ "source": "y = x^2 + 1", "normalized": "x^2 + 1", "variables": ["x"] }

// 请求（未知符号）
parseExpression('y = x^2 + foo(x)', ['x'])
// 抛出 AppError{ code: 'EXPR_UNKNOWN_SYMBOL', message: '表达式包含无法识别的符号或函数名', detail: { symbol: 'foo' } }

// 请求（括号不匹配）
parseExpression('y = (x + 1', ['x'])
// 抛出 AppError{ code: 'EXPR_SYNTAX', message: '表达式无法解析，请检查运算符与括号是否匹配' }
```

---

## 5. 拟合引擎 `core/fit`

### 5.1 主入口

```ts
interface FitOptions {
  lockType: FitType | null;      // null = 自动（走优先级）
  fourierTerms: number | null;   // 锁定傅里叶时的 K，1..8；null = 递增搜索
  minRedundancy?: number;        // 冗余自由度下限，缺省 = FIT_THRESHOLDS.REDUNDANCY_MIN（=1）；常数/一次/二次/三次恒豁免；见 CONTRACT C-1
}
function fitPoints(points: readonly RawPoint[], options: FitOptions): FitOutcome;

/** 按候选类型取因变量尺度（契约 C-18）；只在 fitPoints 主流程调用 */
function scaleFor(type: FitType, p: Preprocessed): number;
```

**`minRedundancy` 语义**：`redundant = n < paramCount + minRedundancy`。缺省用默认值 1；传 `0` 等价于忽略冗余规则（「手动指定拟合类型」路径使用，见 C-13）；传更大值则更保守。**常数 / 一次 / 二次 / 三次恒 `redundant = false`（多项式豁免，契约 C-1）**——否则默认 `minRedundancy = 1` 会让「两点画直线 / 三点画抛物线 / 四点画三次」全部被判冗余而不进自动采用池。`n === paramCount` 时 `notes` 追加「点数等于参数数，结果为插值，外推不可靠」（多项式亦追加，但不影响 `redundant`）。

**`fitPoints` 入参校验（进入求解前，顺序固定）**

| 序 | 条件 | 结果 |
|---|---|---|
| 1 | `options` 非对象 / `lockType` 非 `FitType \| null` | `AppError(FIT_OPTION_INVALID)` |
| 2 | `minRedundancy` 存在且非非负整数 | `AppError(FIT_OPTION_INVALID)` |
| 3 | `fourierTerms` 非 `null` 且非 1..8 整数 | `AppError(FIT_OPTION_INVALID)` |
| 4 | `fourierTerms !== null && lockType !== 'fourier'` | **`AppError(FIT_OPTION_INVALID)`**（不静默忽略，契约 C-13） |

**`lockType !== null` 时强制 `minRedundancy = 0`，优先于调用方传入的 `FitOptions.minRedundancy`**（C-13 是硬规则，不是默认值）。

**示例 A（成功）**

```jsonc
// 请求
fitPoints([{ "id": "p1", "kind": "real2", "x": 0, "y": 1 },
           { "id": "p2", "kind": "real2", "x": 1, "y": 3 },
           { "id": "p3", "kind": "real2", "x": 2, "y": 5 }],
          { "lockType": null, "fourierTerms": null })
// 响应
{ "status": "ok",
  "meta": { "type": "linear", "order": 1, "terms": null, "template": null,
            "coefficients": [{ "name": "a1", "value": 2 }, { "name": "a0", "value": 1 }],
            "r2": 1, "nrmse": 0, "maxResidual": 0,
            "domain": { "xMin": null, "xMax": null, "yMin": null, "yMax": null },
            "expression": "y = 2*x + 1", "notes": [], "confidence": "exact",
            "pointCount": 3, "scale": 5, "epsilon": 5e-6 },
  "candidates": [ /* 十类全部记录，含 applicable=false 及 skipReason */ ] }
```

**示例 B（全部候选超阈值 → 失败）**

```jsonc
// 响应
{ "status": "failed", "reason": "all-over-threshold", "best": { "key": "linear:1", "nrmse": 0.31, "...": "..." },
  "candidates": [ /* ... */ ] }
```

**示例 C（锁定类型不可解）**

```jsonc
// 请求：lockType = 'inverse'，点集不单调
// 响应
{ "status": "failed", "reason": "lock-unsatisfiable", "best": null,
  "candidates": [ { "key": "inverse:quadratic", "applicable": false, "skipReason": "not-monotonic" } ] }
```

### 5.2 单类型求解器（供 debug 逐类验证与「手动指定类型」复用）

```ts
interface SolveContext { scale: number; epsilon: number; acceptNrmse: number; failNrmse: number; redundancyMin: number }

function solveConstant(ctx: SolveContext, points: readonly RawPoint[]): CandidateRecord;
function solvePolynomial(ctx: SolveContext, points: readonly RawPoint[], order: 1 | 2 | 3): CandidateRecord;
function solveElementary(ctx: SolveContext, points: readonly RawPoint[]): readonly CandidateRecord[];   // 每模板一条
function solveInverse(ctx: SolveContext, points: readonly RawPoint[]): CandidateRecord;
function solveImplicit(ctx: SolveContext, points: readonly RawPoint[]): CandidateRecord;
function solveFourier(ctx: SolveContext, points: readonly RawPoint[], fixedTerms: number | null): readonly CandidateRecord[]; // 每 K 一条
function solveMultivariate(ctx: SolveContext, points: readonly RawPoint[]): readonly CandidateRecord[];
function solveComplex(ctx: SolveContext, points: readonly RawPoint[]): readonly CandidateRecord[];
function rankCandidates(candidates: readonly CandidateRecord[], ctx: SolveContext, options: FitOptions): FitOutcome;
```

**约定**：所有 solver **不抛错**；不可解时返回 `applicable: false` + `skipReason`（需求 7.2「不满足则跳过，不报错」）。

**`SolveContext` 约定（契约 C-18）**

- `ctx.scale` / `ctx.epsilon` 由 `fitPoints` 主流程经 `scaleFor(type, p)` 定死；**solver 只读这两个字段，禁止调用 `scaleFor`、禁止从点集自行推尺度**。
- `solveInverse` 内部复用 `solvePolynomial` / `solveElementary` 时**直接传同一 ctx**（外层 `ctx.scale` 已是 `scaleX`，即内部求解的因变量 x 的尺度）；不得在内部再取 `scaleY`。
- `ctx.redundancyMin` **保留**：solver 产出 `CandidateRecord` 时要据此填 `redundant`。它由 `fitPoints` 从 `options.minRedundancy ?? FIT_THRESHOLDS.REDUNDANCY_MIN` **派生**（锁定时强制 0）；**唯一真源仍是 `options`**，业务代码不得另行定义第二处默认值。`rankCandidates` 同时收 `options` 只为读 `lockType`（决定 `FailReason`），不重复读 `minRedundancy`。
- 多项式 solver 恒 `redundant = false`（契约 C-1）。

### 5.3 数值工具 `core/fit/linalg`

```ts
function solveLeastSquaresQR(A: number[][], b: number[]): { ok: true; x: number[] } | { ok: false; reason: 'singular' };
function smallestSingularVector(A: number[][]): { vector: number[]; sigma: number } | null;
function levenbergMarquardt(residual: (p: number[]) => number[], p0: number[], opts: { maxIter: number; tol: number }):
  { converged: boolean; params: number[]; iterations: number };
```

### 5.4 系数求值 `core/fit/evaluate`（T2.11，契约 C-16）

```ts
function evaluateFit(meta: FitMeta, x: number): number;                          // 常数/一次/二次/三次/初等复合/傅里叶
function evaluateInverseX(meta: FitMeta, y: number): number;                    // 反函数参数形式 x = g(y)
function evaluateImplicitF(meta: FitMeta, x: number, y: number): number;        // 隐函数 F(x, y)
function sampleImplicitContour(meta: FitMeta, view: ViewRange): readonly CurveSegment[]; // 视口内 marching squares 等值线
function evaluateMultivariateZ(meta: FitMeta, x: number, y0: number): number;   // 多元 y = y0 截面上的 z
function evaluateComplexProjection(meta: FitMeta, x: number): number;           // 复变 Re(z)–Re(w) 投影
```

**约定**：`layerCurves`、`buildContentBoxes` 与黄金样例抽样点对照**一律调这些函数**，**不得各自重算**，**不得 `parseExpression(meta.expression)`**（6 位有效数字截断会引入误差，契约 C-16）。六个函数全部**不抛错**，非法定义域返回 `NaN`。

---

## 6. 函数单元 `core/model/functionUnit`

```ts
type UnitEvent =
  | { type: 'submitExpression'; source: string }
  | { type: 'clearExpression' }
  | { type: 'addPoint'; point: RawPoint }
  | { type: 'updatePoint'; id: string; point: RawPoint }
  | { type: 'removePoints'; ids: readonly string[] }
  | { type: 'clearPoints' };

interface UnitTransition { unit: FunctionUnit; needsRefit: boolean; refitReason: 'points-changed' | null }

/** failed / 锁定冲突期间 store 暂存的待决快照（契约 C-19） */
interface PendingFit { before: FunctionUnit; afterPoints: readonly RawPoint[]; outcome: FitOutcome }

type FitResolution =
  | { kind: 'resolved'; unit: FunctionUnit; patch: Patch }   // 合并为一条 points 补丁后压栈
  | { kind: 'unresolved'; outcome: FitOutcome };             // 仍 failed → 重开弹窗

function createFunctionUnit(id: string, color: string, createdAt: string, order: number): FunctionUnit;
function applyUnitEvent(unit: FunctionUnit, event: UnitEvent): UnitTransition;   // 只管状态机，不拟合
function applyFitOutcome(unit: FunctionUnit, outcome: FitOutcome): FunctionUnit; // 写 fittedExpression / fitMeta / expressionSource
function resolveFitFailed(pending: PendingFit, choice: 'best' | { lockType: FitType } | 'abandon'): FitResolution;
function resolveLockConflict(pending: PendingFit, choice: 'change-type' | 'abandon'): FitResolution;
```

**约定（契约 C-19）**

- `applyFitOutcome` 遇 `outcome.status === 'failed'` **原样返回入参 unit**（不写回、不压栈）；store 把 `{ before, afterPoints, outcome }` 存为 `PendingFit` 并弹模态窗。
- `FitFailedModal` / `LockConflictModal` 期间**模态**：遮罩拦截全部画布/面板/快捷键，**不可 Esc 或点遮罩关闭**。
- 选择后把「**触发失败的操作 + 选择结果**」**合并成一条 `points` 补丁**压栈（撤销一步回到操作前，重做一步到选择后），不新增第二条补丁。

| 分支 | 写回 | 压栈 |
|---|---|---|
| 失败① 采用当前最优 | 新点集 + `best` 拟合，`confidence = 'low'`，notes 追加「低可信度」 | **压栈** |
| 失败② 手动指定类型 | 新点集 + `lockType = 所选`、`minRedundancy = 0` 重跑结果；仍 failed → 返回 `{ kind: 'unresolved' }` 重开弹窗 | **压栈** |
| 失败③ **放弃本次拟合** | **新点集保留** + `fittedExpression = null` + `fitMeta = null`；有 `manualExpression` → `expressionSource = 'manual'`，否则 `'none'` | **压栈**（`before` 旧点旧拟合 → `after` 新点无拟合） |
| 冲突① 更改类型 | 重跑 `fitPoints` 写回 | **压栈** |
| 冲突② **放弃本次改动** | 点集回退，`after === before` | **不压栈** |

**③ 与冲突② 不可混同**：③ 是拟合失败分支，需求 7.7 规定原始点一律保留，必须压栈；冲突② 是整笔回退，`after === before`，才不压栈。

**示例**

```jsonc
// 请求
applyUnitEvent(unit /* 仅点集 */, { "type": "submitExpression", "source": "y = x + 1" })
// 响应（需求 5.5：仅点集 → 共存，manualExpression 成为渲染依据，fittedExpression 保留）
{ "unit": { "manualExpression": "y = x + 1", "fittedExpression": "y = 2*x + 1",
            "expressionSource": "manual", "...": "..." },
  "needsRefit": false, "refitReason": null }

// 请求
applyUnitEvent(unit /* 共存 */, { "type": "addPoint", "point": { "id": "p9", "kind": "real2", "x": 3, "y": 7 } })
// 响应（共存 → 共存，重新拟合，仅更新 fittedExpression）
{ "unit": { "manualExpression": "y = x + 1", "...": "..." }, "needsRefit": true, "refitReason": "points-changed" }
```

---

## 7. 颜色池 `core/color/palette`

```ts
interface ColorPoolState { assigned: readonly string[]; nextIndex: number; customAssigned: readonly string[] }
function createColorPool(): ColorPoolState;
function acquireColor(pool: ColorPoolState): { pool: ColorPoolState; color: string };
function releaseColor(pool: ColorPoolState, color: string): ColorPoolState;
function markCustomColor(pool: ColorPoolState, color: string): ColorPoolState;   // 手动改色（需求 8.3）
function listPalette(): readonly string[];                                       // 长度 = LIMITS.PALETTE_SIZE
```

**错误**：池耗尽 → `AppError(ERROR_CODE.COLOR_POOL_EXHAUSTED)`（不做循环复用，需求 8.3）。

---

## 8. 历史栈 `core/history`

```ts
interface UnitFields {
  manualExpression: string | null;
  fittedExpression: string | null;
  fitMeta: FitMeta | null;
  expressionSource: ExpressionSource;
  color: string;
  opacity: number;
  visible: boolean;
  fitLockType: FitType | null;
  fourierTerms: number | null;
}

type Patch =
  // 单字段/多字段变更：before/after 只含本次**真正变化**的字段（含 expressionSource）
  | { kind: 'unitFields'; unitId: string; before: Partial<UnitFields>; after: Partial<UnitFields>; colorPool: ColorPoolState | null }
  // 点集变更：原子携带拟合三元组，撤销**不重算**（契约 C-20）
  | { kind: 'points'; unitId: string;
      before: { points: readonly RawPoint[]; fittedExpression: string | null; fitMeta: FitMeta | null; expressionSource: ExpressionSource };
      after:  { points: readonly RawPoint[]; fittedExpression: string | null; fitMeta: FitMeta | null; expressionSource: ExpressionSource } }
  // 新建/删除/复制/排序：原子携带颜色池
  | { kind: 'unitList'; before: { functions: readonly FunctionUnit[]; colorPool: ColorPoolState }; after: { functions: readonly FunctionUnit[]; colorPool: ColorPoolState } }
  | { kind: 'project'; before: ProjectSnapshot; after: ProjectSnapshot };                   // 导入

interface History {
  push(patch: Patch): void;     // 压入撤销栈并清空重做栈；超过深度丢弃最旧
  undo(): Patch | null;
  redo(): Patch | null;
  canUndo(): boolean; canRedo(): boolean;
  undoDepth(): number; redoDepth(): number;
}
function createHistory(depth?: number): History;   // 默认 LIMITS.HISTORY_DEPTH = 100
```

**约定（契约 C-20）**

- `points` 补丁**原子含** `points` + `fittedExpression` + `fitMeta` + `expressionSource`；撤销时**直接回写快照，不重新拟合**。
- `unitFields` 的 `before`/`after` 是 `Partial<UnitFields>`，**只含本次真正变化的字段**（含 `expressionSource`）；未出现字段保持原值。
- 手动改色走 `unitFields` 且**原子携带 `colorPool`**（`null` = 本次未改池）；新建/删除/复制/排序走 `unitList`，**必须携带 `colorPool`**。
- `colorPool` 撤销**必须同时回退 `assigned` / `nextIndex` / `customAssigned` 三项**，不得只回退 `assigned`（否则撤销后颜色重复分配或错位）。
- `before`/`after` 中未变化的 `points` 数组必须**复用同一引用**（结构共享，需求 23 风险表「历史栈内存」）。

---

## 9. 拾取 `core/pick`

```ts
interface PickTarget { unitId: string; layerOrder: number; expression: string; segments: readonly CurveSegment[] }
type PickResult =
  | { hit: true; x: number; y: number; unitId: string; expression: string; distancePx: number }
  | { hit: false; x: number; y: number };
function pickAt(sx: number, sy: number, vp: Viewport, targets: readonly PickTarget[], tolerancePx?: number): PickResult;
```

**约定**：默认 `tolerancePx = RENDER.PICK_TOLERANCE`（8）；多条命中取距离最小者，距离相同取 `layerOrder` 更大者（需求 11.1）。

---

## 10. 标注避让 `core/labels/placement`

```ts
interface LabelCandidate { unitId: string; text: string; tag: 'manual' | 'fitted' | null; anchors: readonly { x: number; y: number }[] }
interface Rect { x: number; y: number; width: number; height: number }
interface PlacedLabel { unitId: string; text: string; tag: string | null; rect: Rect; anchor: { x: number; y: number }; offset: 'right' | 'left' | 'up' | 'down' }
function placeLabels(candidates: readonly LabelCandidate[], obstacles: readonly Rect[], fontSize: number): PlacedLabel[];

/** 标注字号（契约 C-23）：全画布统一单值，clamp 到 [RENDER.LABEL_FONT_MIN, RENDER.LABEL_FONT_MAX]（10–14） */
function computeLabelFontSize(canvasHeightPx: number): number;
```

**约定**：按候选顺序依次尝试 右/左/上/下 四个偏移，取首个不与已有标注、不与障碍矩形相交的位置；全失败取重叠面积最小者（需求 10）。

**字号约定（契约 C-23）**：标注字号由**调用方**用 `computeLabelFontSize(canvasHeightPx)` 算好、传**单值**给 `placeLabels`；**全画布统一一个字号**，`placeLabels` 只做几何避让，**不按候选各自算字号**。clamp 边界引用 `RENDER.LABEL_FONT_MIN` / `RENDER.LABEL_FONT_MAX` 导入值，禁止写数字字面量。

---

## 11. 导入导出 `core/io`

```ts
type IoFormat = 'ftrc' | 'json' | 'text' | 'csv' | 'unknown';

function detectFormat(filename: string, text: string): IoFormat;
function serializeProject(state: ProjectState): string;                 // 产出 .ftrc 文本
function parseProject(text: string): ProjectParseResult;               // .ftrc / .json
function parseTextUnits(text: string): UnitsParseResult;               // .txt / .md
function parseCsvUnits(text: string): UnitsParseResult;                // .csv
function exportText(state: ProjectState, opts: { detail: 'brief' | 'full'; includeHidden: boolean }): string;
function exportMarkdown(state: ProjectState, opts: { includeHidden: boolean }): string;
function exportCsv(state: ProjectState, opts: { includeHidden: boolean }): string;

type ProjectParseResult =
  | { ok: true; project: ProjectFile; report: ParseReport }
  | { ok: false; code: 'IMPORT_CORRUPT' | 'IMPORT_VERSION_TOO_NEW' | 'FUNC_LIMIT'; message: string; report: ParseReport };

type UnitsParseResult =
  | { ok: true; units: readonly FunctionUnit[]; report: ParseReport }
  | { ok: false; code: 'IMPORT_CORRUPT'; message: string; report: ParseReport };

interface ParseReport { parsedFunctions: number; skippedItems: number; skipped: readonly { line: number; reason: string }[] }
```

**约定**：导出模板与识别规则共用 `core/io/fields.ts` 的同一份字段定义（需求 23 风险表「导入格式漂移」）；导出结果必须能被识别规则完整还原（需求 15.3、22.6）。

**`parseTextUnits` 分组规则（契约 C-22）**：五条规则按固定顺序、先命中先归属，详见 DATA.md §9.4——① `##` 及以上标题或 `### 函数 N` 开新块；② `函数 N` / `[N]` / `#N` 行开新块；③ 无标记时每遇表达式行即开新块；④ 「手动」标签归 `manualExpression`、「拟合」标签归 `fittedExpression`、无标签默认归 `manualExpression`；⑤ 无法归属的行记入 `ParseReport.skipped`，**必须带原始行号**。

---

## 12. 错误码表

| code | 文案（需求 17 原文） | 呈现 | 触发条件 | 抛出位置 |
|---|---|---|---|---|
| `EXPR_SYNTAX` | 表达式无法解析，请检查运算符与括号是否匹配 | 行内提示，卡片标红 | math.js 解析失败 | `core/expr/parse` |
| `EXPR_UNKNOWN_SYMBOL` | 表达式包含无法识别的符号或函数名 | 行内提示 | 出现非白名单符号/函数名 | `core/expr/parse` |
| `COORD_INVALID` | 坐标必须为数字，请检查输入内容 | 行内提示 | 录入点含非有限数 | `core/model`、`core/io` |
| `POINTS_INSUFFICIENT` | 当前点数不足以执行任何可用的拟合类型 | 行内提示，保留点集 | 有效点数 = 0 | `stores/project`（core 返回 `status:'failed', reason:'empty-points'`） |
| `FIT_FAILED` | 当前点集无法用内置类型良好表达，请选择处理方式 | 模态弹窗，三选项 | 全部候选 nRMSE > 5% | 视图层（core 返回 `status:'failed'`） |
| `LOCK_CONFLICT` | 该操作不满足当前锁定的函数类型 | 模态弹窗，两选项 | 锁定类型下不可解/超阈值/点数不足 | 视图层（core 返回 `reason:'lock-unsatisfiable'`） |
| `FUNC_LIMIT` | 已达 200 个函数上限，请先删除部分函数 | 轻提示 | 新建/复制/导入超出 `LIMITS.MAX_FUNCTIONS` | `stores/project`、`core/io` |
| `IMPORT_CORRUPT` | 文件内容不完整或格式不符，无法导入 | 模态弹窗 | JSON 解析失败、必需字段缺失且无法迁移 | `core/io/*` |
| `IMPORT_VERSION_TOO_NEW` | 该文件由更高版本生成，当前版本无法读取 | 模态弹窗 | `schemaVersion > SCHEMA_VERSION` | `core/io/project` |
| `IMPORT_PARTIAL` | 已导入 N 个函数，M 条数据被跳过，详见报告 | 结果面板 | 解析成功但有条目被跳过 | 视图层 |
| `COLOR_INVALID` | RGB 数值需在 0 至 255 之间 | 行内提示 | RGB 分量越界或非整数 | `stores/project` |
| `RANGE_INVALID` | 最小值必须小于最大值 | 行内提示 | 手动范围非法、画布尺寸非法 | `core/geometry/viewport` |
| `COLOR_POOL_EXHAUSTED` | 调色池已用尽，请先删除部分函数或释放颜色 | 轻提示 | 无未分配颜色 | `core/color/palette` |
| `KIND_MIXED` | 同一函数内的点必须属于同一数据类型 | 行内提示 | 单元内点 `kind` 不一致（契约 C-5） | `core/fit/preprocess` |
| `FIT_OPTION_INVALID` | 拟合参数非法，请检查输入内容 | 行内提示 | `FitOptions` 字段越界或非整数（`minRedundancy` 须为非负整数、`fourierTerms` 须为 1..8 整数）；或 `fourierTerms !== null && lockType !== 'fourier'`（契约 C-1、C-13） | `core/fit/index` |

**本表即 `ERROR_CODE` 冻结枚举的定义真源**（实现位于 `src/core/errors.ts`，两者必须逐项一致）。

内部不可解原因（`singular`、`not-converged`、`degenerate`、`not-monotonic`、`domain-violated`、`x-range-zero`、`y-range-zero`、`no-third-dimension`、`not-complex`、`points-insufficient`、`residual-over-threshold`）**只以 `CandidateRecord.skipReason` 呈现**（取值见 §2 的 `SkipReason`），不进入 `ERROR_CODE`，不直接面向用户。

---

## 13. 版本与兼容

| 项 | 约定 |
|---|---|
| `schemaVersion` | 读取时校验；`> SCHEMA_VERSION` → `IMPORT_VERSION_TOO_NEW` 拒绝；`<` 或缺失 → 按 `core/io/project` 迁移表补默认值 |
| `appVersion` | 仅记录，不参与兼容判断 |
| 导出时间 | `exportedAt` 由调用方传入（core 不读系统时钟） |
| 迁移表 | 位于 `core/io/project.ts`，每个版本一条纯函数 `migrate_vN` |
