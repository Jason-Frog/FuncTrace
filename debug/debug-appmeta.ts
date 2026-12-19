import {
  APP_VERSION, SCHEMA_VERSION, LIMITS, MODE, TOOL, EXPRESSION_SOURCE, POINT_KIND,
  FIT_TYPE, FIT_TYPE_PRIORITY, FIT_CONFIDENCE, FIT_THRESHOLDS, RENDER,
} from '../src/core/appMeta';
import { AppError, ERROR_CODE } from '../src/core/errors';

console.log('=== debug-appmeta ===');

let failCount = 0;
function check(name: string, actual: unknown, expected: unknown, print?: string): void {
  const ok = actual === expected;
  if (!ok) failCount += 1;
  console.log(
    `  [${ok ? 'OK' : 'FAIL'}] ${name}: 实得 ${format(actual)}（期望 ${format(expected)}）${print !== undefined ? ` ${print}` : ''}`,
  );
}

function format(v: unknown): string {
  return typeof v === 'string' ? `'${v}'` : String(v);
}

function frozen(name: string, obj: object): void {
  const ok = Object.isFrozen(obj);
  if (!ok) failCount += 1;
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name} 顶层冻结: 实得 ${ok}（期望 true）`);
}

console.log('常量打印与顶层冻结断言:');
console.log(`  APP_VERSION = '${APP_VERSION}'`);
console.log(`  SCHEMA_VERSION = ${SCHEMA_VERSION}`);
console.log(`  LIMITS = ${JSON.stringify(LIMITS)}`);
console.log(`  MODE = ${JSON.stringify(MODE)}`);
console.log(`  TOOL = ${JSON.stringify(TOOL)}`);
console.log(`  EXPRESSION_SOURCE = ${JSON.stringify(EXPRESSION_SOURCE)}`);
console.log(`  POINT_KIND = ${JSON.stringify(POINT_KIND)}`);
console.log(`  FIT_TYPE = ${JSON.stringify(FIT_TYPE)}`);
console.log(`  FIT_TYPE_PRIORITY = ${JSON.stringify(FIT_TYPE_PRIORITY)}`);
console.log(`  FIT_CONFIDENCE = ${JSON.stringify(FIT_CONFIDENCE)}`);
console.log(`  FIT_THRESHOLDS = ${JSON.stringify(FIT_THRESHOLDS)}`);
console.log(`  RENDER = ${JSON.stringify(RENDER)}`);
console.log(`  ERROR_CODE = ${JSON.stringify(ERROR_CODE)}`);

frozen('LIMITS', LIMITS);
frozen('MODE', MODE);
frozen('TOOL', TOOL);
frozen('EXPRESSION_SOURCE', EXPRESSION_SOURCE);
frozen('POINT_KIND', POINT_KIND);
frozen('FIT_TYPE', FIT_TYPE);
frozen('FIT_TYPE_PRIORITY', FIT_TYPE_PRIORITY);
frozen('FIT_CONFIDENCE', FIT_CONFIDENCE);
frozen('FIT_THRESHOLDS', FIT_THRESHOLDS);
frozen('RENDER', RENDER);
frozen('ERROR_CODE', ERROR_CODE);

// 冻结不可变：ESM 严格模式下向冻结对象写入抛 TypeError
const writeProbe: Record<string, number> = { ...RENDER };
Object.freeze(writeProbe);
let threwFreeze = false;
try {
  writeProbe['PICK_TOLERANCE'] = 999;
} catch (e) {
  threwFreeze = e instanceof TypeError;
}
check('冻结对象写入抛 TypeError', threwFreeze, true);
check('冻结对象写入后值不变 RENDER.PICK_TOLERANCE', RENDER.PICK_TOLERANCE, 8);
check('冻结探针写入后值不变', writeProbe.PICK_TOLERANCE, 8);

console.log('冻结常量值断言（期望值内置）:');
check('LIMITS.MAX_FUNCTIONS', LIMITS.MAX_FUNCTIONS, 200);
check('LIMITS.HISTORY_DEPTH', LIMITS.HISTORY_DEPTH, 100);
check('LIMITS.PALETTE_SIZE', LIMITS.PALETTE_SIZE, 240);
check('LIMITS.POLY_MAX_ORDER', LIMITS.POLY_MAX_ORDER, 3);
check('LIMITS.FOURIER_MIN_TERMS', LIMITS.FOURIER_MIN_TERMS, 1);
check('LIMITS.FOURIER_MAX_TERMS', LIMITS.FOURIER_MAX_TERMS, 8);
check('LIMITS.OPACITY_MIN', LIMITS.OPACITY_MIN, 0);
check('LIMITS.OPACITY_MAX', LIMITS.OPACITY_MAX, 1);
check('LIMITS.RGB_MIN', LIMITS.RGB_MIN, 0);
check('LIMITS.RGB_MAX', LIMITS.RGB_MAX, 255);
check('MODE.BROWSE', MODE.BROWSE, 'browse');
check('MODE.PLOT', MODE.PLOT, 'plot');
check('TOOL.NONE', TOOL.NONE, 'none');
check('TOOL.ERASER', TOOL.ERASER, 'eraser');
check('TOOL.BOX_SELECT', TOOL.BOX_SELECT, 'boxSelect');
check('EXPRESSION_SOURCE.MANUAL', EXPRESSION_SOURCE.MANUAL, 'manual');
check('EXPRESSION_SOURCE.FITTED', EXPRESSION_SOURCE.FITTED, 'fitted');
check('EXPRESSION_SOURCE.NONE', EXPRESSION_SOURCE.NONE, 'none');
check('POINT_KIND.REAL2', POINT_KIND.REAL2, 'real2');
check('POINT_KIND.REAL3', POINT_KIND.REAL3, 'real3');
check('POINT_KIND.COMPLEX', POINT_KIND.COMPLEX, 'complex');
check('FIT_TYPE.CONSTANT', FIT_TYPE.CONSTANT, 'constant');
check('FIT_TYPE.LINEAR', FIT_TYPE.LINEAR, 'linear');
check('FIT_TYPE.QUADRATIC', FIT_TYPE.QUADRATIC, 'quadratic');
check('FIT_TYPE.CUBIC', FIT_TYPE.CUBIC, 'cubic');
check('FIT_TYPE.ELEMENTARY', FIT_TYPE.ELEMENTARY, 'elementary');
check('FIT_TYPE.INVERSE', FIT_TYPE.INVERSE, 'inverse');
check('FIT_TYPE.IMPLICIT', FIT_TYPE.IMPLICIT, 'implicit');
check('FIT_TYPE.FOURIER', FIT_TYPE.FOURIER, 'fourier');
check('FIT_TYPE.MULTIVARIATE', FIT_TYPE.MULTIVARIATE, 'multivariate');
check('FIT_TYPE.COMPLEX', FIT_TYPE.COMPLEX, 'complex');
check('FIT_CONFIDENCE.EXACT', FIT_CONFIDENCE.EXACT, 'exact');
check('FIT_CONFIDENCE.ACCEPTED', FIT_CONFIDENCE.ACCEPTED, 'accepted');
check('FIT_CONFIDENCE.LOW', FIT_CONFIDENCE.LOW, 'low');
check('FIT_THRESHOLDS.EPSILON_SCALE', FIT_THRESHOLDS.EPSILON_SCALE, 1e-6);
check('FIT_THRESHOLDS.ACCEPT_NRMSE', FIT_THRESHOLDS.ACCEPT_NRMSE, 0.01);
check('FIT_THRESHOLDS.FAIL_NRMSE', FIT_THRESHOLDS.FAIL_NRMSE, 0.05);
check('FIT_THRESHOLDS.REDUNDANCY_MIN', FIT_THRESHOLDS.REDUNDANCY_MIN, 1);
check('FIT_THRESHOLDS.LM_MAX_ITER', FIT_THRESHOLDS.LM_MAX_ITER, 50);
check('FIT_THRESHOLDS.LM_TOL', FIT_THRESHOLDS.LM_TOL, 1e-10);
check('RENDER.POINT_DIAMETER', RENDER.POINT_DIAMETER, 8);
check('RENDER.POINT_STROKE', RENDER.POINT_STROKE, 1.5);
check('RENDER.PICK_TOLERANCE', RENDER.PICK_TOLERANCE, 8);
check('RENDER.AUTO_MARGIN', RENDER.AUTO_MARGIN, 0.10);
check('RENDER.DEFAULT_RANGE', RENDER.DEFAULT_RANGE, 10);
check('RENDER.LABEL_FONT_MIN', RENDER.LABEL_FONT_MIN, 10);
check('RENDER.LABEL_FONT_MAX', RENDER.LABEL_FONT_MAX, 14);
check('RENDER.ANIM_MS_MIN', RENDER.ANIM_MS_MIN, 150);
check('RENDER.ANIM_MS_MAX', RENDER.ANIM_MS_MAX, 250);
check('RENDER.IDLE_REFINE_MS', RENDER.IDLE_REFINE_MS, 150);
check('APP_VERSION', APP_VERSION, '1.0.0');
check('SCHEMA_VERSION', SCHEMA_VERSION, 1);

console.log('FIT_TYPE_PRIORITY 结构断言:');
check('优先级数组长度', FIT_TYPE_PRIORITY.length, 10);
const first = FIT_TYPE_PRIORITY[0];
check('优先级首项（与导入 FIT_TYPE.CONSTANT 比较）', first, FIT_TYPE.CONSTANT);
const expectedPriority: readonly string[] = Object.freeze([
  'constant', 'linear', 'quadratic', 'cubic', 'elementary',
  'inverse', 'implicit', 'fourier', 'multivariate', 'complex',
]);
check('优先级序列逐项 ===', FIT_TYPE_PRIORITY.join(','), expectedPriority.join(','));
const validTypes = new Set<string>(Object.values(FIT_TYPE));
let allKnown = FIT_TYPE_PRIORITY.every((t) => validTypes.has(t));
check('优先级每一项均为 FIT_TYPE 合法值', allKnown, true);

console.log('ERROR_CODE / AppError 断言:');
check('ERROR_CODE 条目数', Object.keys(ERROR_CODE).length, 15);
const codeKeys = Object.keys(ERROR_CODE) as Array<keyof typeof ERROR_CODE>;
let keysMatchValues = codeKeys.every((k) => ERROR_CODE[k] === k);
check('ERROR_CODE 键名与值一致', keysMatchValues, true);
{
  const err = new AppError(ERROR_CODE.COORD_INVALID, '坐标必须为数字，请检查输入内容', { index: 2 });
  const isAppError = err instanceof AppError;
  check('AppError instanceof AppError', isAppError, true);
  check('AppError instanceof Error', err instanceof Error, true);
  check('AppError.code', err.code, ERROR_CODE.COORD_INVALID);
  check('AppError.message', err.message, '坐标必须为数字，请检查输入内容');
  check('AppError.name', err.name, 'AppError');
  check('AppError.detail', err.detail !== undefined && err.detail['index'], 2);
  const errNoDetail = new AppError(ERROR_CODE.FIT_FAILED, '当前点集无法用内置类型良好表达，请选择处理方式');
  check('无 detail 时 detail 为 undefined', errNoDetail.detail, undefined);
}
{
  // detail 冻结：外层修改探针不影响已冻结快照
  const src: Record<string, number> = { a: 1 };
  const err = new AppError(ERROR_CODE.IMPORT_CORRUPT, '文件内容不完整或格式不符，无法导入', src);
  src['a'] = 999; // detail 是拷贝快照，源对象本身不冻结、可继续修改
  check('源对象后续修改不传播到 detail 快照', err.detail !== undefined && err.detail['a'], 1);
  check('detail 顶层冻结', err.detail !== undefined && Object.isFrozen(err.detail), true);
}

console.log('本模块 debug 模式支持参数：无（用例内置）');
if (failCount === 0) {
  console.log('全部断言通过');
} else {
  console.log(`断言失败 ${failCount} 条:`);
  console.log('  见上方 [FAIL] 行清单');
}
