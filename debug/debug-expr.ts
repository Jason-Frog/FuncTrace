// debug/debug-expr.ts — T3.1 表达式解析求值验收脚本（TEST.md §5.7 EX-01…EX-08）
// 无参数，用例与期望值全部内置写死；结构照 debug-fit-preprocess.ts 的助手风格。
// errCheck 三重校验：e instanceof AppError + e.code === 期望 + e.message 含子串。
import { AppError, ERROR_CODE } from '../src/core/errors';
import { parseExpression } from '../src/core/expr/parse';

console.log('=== debug-expr ===');

const failureList: string[] = [];

function report(name: string, ok: boolean, detail: string): void {
  if (!ok) {
    failureList.push(`${name} — ${detail}`);
  }
  console.log(`  [${ok ? 'OK' : 'FAIL'}] ${name} ${detail}`);
}

/** 离散断言：=== */
function eqCheck(name: string, input: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected;
  report(name, ok, `输入 ${input} 实得 ${String(actual)}（期望 ${String(expected)}，===）`);
}

/** 数值断言（绝对容差，ε 写死在调用处） */
function numCheck(name: string, input: string, actual: number, expected: number, eps: number): void {
  const diff = Math.abs(actual - expected);
  const ok = diff <= eps;
  report(name, ok, `输入 ${input} 实得 ${actual}（期望 ${expected}，|差| = ${diff.toExponential(3)}，ε = ${eps}）`);
}

/** 异常断言：AppError + code + 消息子串三重校验；返回实抛 AppError（或 null）供 detail 附加断言 */
function errCheck(name: string, input: string, expectedCode: string, msgSub: string, fn: () => void): AppError | null {
  let thrown: unknown;
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    thrown = e;
  }
  if (!threw) {
    report(name, false, `输入 ${input} 未抛错（期望 AppError, code=${expectedCode}，消息含 '${msgSub}'）`);
    return null;
  }
  const appErr = thrown instanceof AppError ? thrown : null;
  const isApp = appErr !== null;
  const code = isApp ? appErr.code : '(非 AppError)';
  const msg = thrown instanceof Error ? thrown.message : String(thrown);
  const ok = isApp && code === expectedCode && msg.includes(msgSub);
  report(name, ok, `输入 ${input} 实得 AppError(code=${code}, msg='${msg}')（期望 code=${expectedCode} 且消息含 '${msgSub}'）`);
  return appErr;
}

/** noUncheckedIndexedAccess 安全取元素 */
function at<T>(arr: readonly T[], i: number): T | undefined {
  return arr[i];
}

/** 越过类型系统喂脏数据（防御分支验证；不用 as any） */
function parse(src: unknown, allowed: readonly string[]): ReturnType<typeof parseExpression> {
  return parseExpression(src as string, allowed);
}

// ============================================================
// EX-01：前缀剥离 + variables 收集 + 求值
// ============================================================
console.log('\nEX-01 前缀剥离 y= + variables + 求值:');
{
  const p = parseExpression('y = x^2 + 1', ['x']);
  eqCheck("EX-01 normalized === 'x^2 + 1'", "'y = x^2 + 1'", p.normalized, 'x^2 + 1');
  eqCheck('EX-01 variables.length === 1', "'y = x^2 + 1'", p.variables.length, 1);
  eqCheck("EX-01 variables[0] === 'x'", "'y = x^2 + 1'", at(p.variables, 0), 'x');
  eqCheck("EX-01 source 原样 === 'y = x^2 + 1'", "'y = x^2 + 1'", p.source, 'y = x^2 + 1');
  eqCheck('EX-01 evaluate({x:2}) === 5', "x=2, 'y = x^2 + 1'", p.evaluate({ x: 2 }), 5);
  eqCheck('EX-01 evaluate({x:-3}) === 10', "x=-3, 'y = x^2 + 1'", p.evaluate({ x: -3 }), 10);
}

// ============================================================
// EX-02：f(x) = 前缀 + 三角函数（ε = 1e-9）
// ============================================================
console.log('\nEX-02 前缀剥离 f(x)= + 数值容差（ε = 1e-9）:');
{
  const p = parseExpression('f(x) = sin(2*x)', ['x']);
  eqCheck("EX-02 normalized === 'sin(2*x)'", "'f(x) = sin(2*x)'", p.normalized, 'sin(2*x)');
  numCheck('EX-02 evaluate({x:Math.PI/2}) ≈ 0（sin(π)）', "x=Math.PI/2, 'f(x) = sin(2*x)'", p.evaluate({ x: Math.PI / 2 }), 0, 1e-9);
}

// ============================================================
// EX-03：未知函数名 → EXPR_UNKNOWN_SYMBOL, detail.symbol === 'foo'
// ============================================================
console.log('\nEX-03 未知函数名:');
{
  const e = errCheck(
    "EX-03 'y = x^2 + foo(x)' 抛 EXPR_UNKNOWN_SYMBOL",
    "'y = x^2 + foo(x)'",
    ERROR_CODE.EXPR_UNKNOWN_SYMBOL,
    '表达式包含无法识别的符号或函数名',
    () => parseExpression('y = x^2 + foo(x)', ['x']),
  );
  eqCheck("EX-03 detail.symbol === 'foo'", "'y = x^2 + foo(x)'", e?.detail?.symbol, 'foo');
}

// ============================================================
// EX-04：语法错误 → EXPR_SYNTAX
// ============================================================
console.log('\nEX-04 语法错误:');
errCheck(
  "EX-04 'y = (x + 1' 抛 EXPR_SYNTAX",
  "'y = (x + 1'",
  ERROR_CODE.EXPR_SYNTAX,
  '表达式无法解析',
  () => parseExpression('y = (x + 1', ['x']),
);

// ============================================================
// EX-05：ln(-1) → Complex → NaN，不抛错
// ============================================================
console.log('\nEX-05 ln(-1) 返回 NaN 不抛错:');
{
  const p = parseExpression('y = ln(x)', ['x']);
  let r: number | undefined;
  let threw = false;
  try {
    r = p.evaluate({ x: -1 });
  } catch {
    threw = true;
  }
  report("EX-05 evaluate({x:-1}) 不抛错", !threw, threw ? "输入 'y = ln(x)' x=-1 抛错" : "输入 'y = ln(x)' x=-1 正常返回");
  eqCheck('EX-05 Number.isNaN(result) === true', "x=-1, 'y = ln(x)'", threw ? '(抛错)' : Number.isNaN(r as number), true);
}

// ============================================================
// EX-06：白名单外变量 → EXPR_UNKNOWN_SYMBOL, detail.symbol === 'y'
// ============================================================
console.log('\nEX-06 白名单外变量:');
{
  const e = errCheck(
    "EX-06 'z = x + y' 白名单 ['x'] 抛 EXPR_UNKNOWN_SYMBOL",
    "'z = x + y'",
    ERROR_CODE.EXPR_UNKNOWN_SYMBOL,
    '表达式包含无法识别的符号或函数名',
    () => parseExpression('z = x + y', ['x']),
  );
  eqCheck("EX-06 detail.symbol === 'y'", "'z = x + y'", e?.detail?.symbol, 'y');
}

// ============================================================
// EX-07：隐式乘法 2x
// ============================================================
console.log('\nEX-07 隐式乘法:');
{
  const p = parseExpression('y = 2x', ['x']);
  eqCheck("EX-07 normalized === '2x'", "'y = 2x'", p.normalized, '2x');
  eqCheck('EX-07 evaluate({x:3}) === 6', "x=3, 'y = 2x'", p.evaluate({ x: 3 }), 6);
}

// ============================================================
// EX-08（契约 C-23）：大小写原样保留、不补乘号、不重排、不化简
// ============================================================
console.log('\nEX-08 契约 C-23 禁止规范化:');
{
  const pY = parseExpression('Y =  2X + 1 ', ['X']);
  eqCheck("EX-08a normalized === '2X + 1'（大小写原样、不补乘号、不重排）", "'Y =  2X + 1 '", pY.normalized, '2X + 1');
  eqCheck('EX-08a source 原样含空白 === \'Y =  2X + 1 \'', "'Y =  2X + 1 '", pY.source, 'Y =  2X + 1 ');
  eqCheck('EX-08a evaluate({X:2}) === 5', "X=2, 'Y =  2X + 1 '", pY.evaluate({ X: 2 }), 5);

  const pB = parseExpression('y=2*x+1', ['x']);
  eqCheck("EX-08b normalized === '2*x+1'", "'y=2*x+1'", pB.normalized, '2*x+1');

  const pC = parseExpression('f(x) = x', ['x']);
  eqCheck("EX-08c normalized === 'x'", "'f(x) = x'", pC.normalized, 'x');

  const pD = parseExpression('w = z^2', ['z']);
  eqCheck("EX-08d normalized === 'z^2'", "'w = z^2'", pD.normalized, 'z^2');
  eqCheck('EX-08d variables.length === 1', "'w = z^2'", pD.variables.length, 1);
  eqCheck("EX-08d variables[0] === 'z'", "'w = z^2'", at(pD.variables, 0), 'z');
}

// ============================================================
// 退化输入段
// ============================================================
console.log('\n退化输入（防御分支）:');
{
  errCheck(
    '退化 src=42（非字符串）→ AppError(EXPR_SYNTAX)',
    '42',
    ERROR_CODE.EXPR_SYNTAX,
    '表达式',
    () => parse(42, ['x']),
  );

  let threwRange = false;
  let rangeErrName = '(未抛错)';
  try {
    parseExpression('y = x', null as unknown as readonly string[]);
  } catch (e) {
    if (e instanceof RangeError) {
      threwRange = true;
      rangeErrName = 'RangeError';
    } else {
      rangeErrName = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
  }
  eqCheck('退化 allowedVariables=null → RangeError', 'null', threwRange ? rangeErrName : rangeErrName, 'RangeError');

  errCheck("退化 空串 '' → EXPR_SYNTAX", "''", ERROR_CODE.EXPR_SYNTAX, '表达式无法解析', () =>
    parseExpression('', ['x']),
  );
  errCheck("退化 纯前缀 'y =' → EXPR_SYNTAX", "'y ='", ERROR_CODE.EXPR_SYNTAX, '表达式无法解析', () =>
    parseExpression('y =', ['x']),
  );

  const pMiss = parseExpression('y = x + 1', ['x']);
  let missVal: number | undefined;
  let missThrew = false;
  try {
    missVal = pMiss.evaluate({});
  } catch {
    missThrew = true;
  }
  report('退化 evaluate 缺变量不抛错', !missThrew, missThrew ? "输入 'y = x + 1' evaluate({}) 抛错" : "输入 'y = x + 1' evaluate({}) 正常返回");
  eqCheck('退化 evaluate({}) 缺变量返回 NaN', "evaluate({}), 'y = x + 1'", missThrew ? '(抛错)' : String(missVal), String(Number.NaN));

  const eFoo = errCheck(
    "退化 非白名单函数 'y = foo(1)' → EXPR_UNKNOWN_SYMBOL",
    "'y = foo(1)'",
    ERROR_CODE.EXPR_UNKNOWN_SYMBOL,
    '表达式包含无法识别的符号或函数名',
    () => parseExpression('y = foo(1)', ['x']),
  );
  eqCheck("退化 detail.symbol === 'foo'", "'y = foo(1)'", eFoo?.detail?.symbol, 'foo');
}

// ============================================================
// 末行汇总（格式写死）
// ============================================================
console.log(
  failureList.length === 0
    ? '全部断言通过'
    : `断言失败 ${failureList.length} 条:\n  ${failureList.join('\n  ')}`,
);
