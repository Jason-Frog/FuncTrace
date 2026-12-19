// src/core/expr/parse.ts — T3.1 表达式解析（API.md §4，唯一真源）
// 契约 C-23：禁止任何规范化 —— 不重排项序、不补乘号、不改大小写、不化简、不调 mathjs.simplify。
// normalized 仅 = 剥离前缀（^\s*(y|f(x)|z|w)\s*=\s*，i 标志）后首尾 trim。
// core 中仅 core/expr/ 允许 import mathjs。
import * as mathjs from 'mathjs';
import { AppError, ERROR_CODE } from '../errors';
import { compileExpression } from './evaluate';

/** 数学常量符号（合法，不计入 variables；另含 mathjs 上存在的非函数常量） */
const MATH_CONSTANTS: readonly string[] = ['pi', 'e', 'tau', 'i', 'phi'];

/**
 * 函数白名单（DATA.md §1.1 写死）。
 * 注：'ln' 不是 mathjs 内置函数（v14 无 ln），求值时由 evaluate.ts 以作用域别名映射为自然对数。
 */
const KNOWN_FUNCTIONS: ReadonlySet<string> = new Set([
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'exp', 'ln', 'log',
  'sqrt', 'abs', 'sign', 'floor', 'ceil', 'round', 'min', 'max', 'pow',
]);

/** 已知常量判定：mathjs 模块命名空间上存在自身属性（原型链安全）且非函数 */
function isKnownConstant(name: string): boolean {
  const v = Object.getOwnPropertyDescriptor(mathjs, name)?.value;
  return v !== undefined && typeof v !== 'function';
}

export interface ParsedExpression {
  /** 用户原始输入，原样保留 */
  source: string;
  /** 剥离前缀后只 trim（契约 C-23） */
  normalized: string;
  /** 实际用到的变量（白名单内、首次出现顺序去重） */
  variables: readonly string[];
  /** 求值；非法值返回 NaN，不抛错 */
  evaluate(vars: Readonly<Record<string, number>>): number;
}

/** 前缀剥离（大小写不敏感、允许空白）；无前缀则原样 trim。禁止任何其他规范化（C-23）。 */
function stripPrefix(src: string): string {
  const PREFIX_RE = /^\s*(?:y|f\s*\(\s*x\s*\)|z|w)\s*=\s*/i;
  return PREFIX_RE.test(src) ? src.replace(PREFIX_RE, '').trim() : src.trim();
}

export function parseExpression(src: string, allowedVariables: readonly string[]): ParsedExpression {
  // 入口防御：先类型后内容
  if (typeof src !== 'string') {
    throw new AppError(ERROR_CODE.EXPR_SYNTAX, '表达式必须是字符串');
  }
  if (
    !Array.isArray(allowedVariables) ||
    allowedVariables.some((v) => typeof v !== 'string')
  ) {
    throw new RangeError('表达式解析输入无效：allowedVariables 必须是字符串数组');
  }

  const normalized = stripPrefix(src);
  if (normalized.length === 0) {
    throw new AppError(ERROR_CODE.EXPR_SYNTAX, '表达式无法解析，请检查运算符与括号是否匹配');
  }

  let node;
  try {
    node = mathjs.parse(normalized);
  } catch {
    throw new AppError(ERROR_CODE.EXPR_SYNTAX, '表达式无法解析，请检查运算符与括号是否匹配');
  }

  // 符号检查：遍历语法树收集 SymbolNode
  const allowed = new Set<string>(allowedVariables);
  const variables: string[] = [];
  const seen = new Set<string>();
  node.traverse((child, path, parent) => {
    if (child.type !== 'SymbolNode') return;
    const name = (child as { name?: unknown }).name;
    if (typeof name !== 'string') return;
    if (parent !== null && parent !== undefined && parent.type === 'FunctionNode' && path === 'fn') {
      // a) 函数名：必须在白名单内（DATA.md §1.1）
      if (!KNOWN_FUNCTIONS.has(name)) {
        throw new AppError(ERROR_CODE.EXPR_UNKNOWN_SYMBOL, '表达式包含无法识别的符号或函数名', { symbol: name });
      }
      return;
    }
    // b) 数学常量：合法，不计入 variables
    if (MATH_CONSTANTS.includes(name) || isKnownConstant(name)) return;
    // c) 其余符号必须在白名单内
    if (!allowed.has(name)) {
      throw new AppError(ERROR_CODE.EXPR_UNKNOWN_SYMBOL, '表达式包含无法识别的符号或函数名', { symbol: name });
    }
    if (!seen.has(name)) {
      seen.add(name);
      variables.push(name);
    }
  });

  // parse 时编译一次缓存（evaluate 委托 evaluate.ts 的求值闭包：非法值返回 NaN，不抛错）
  const evaluateFn = compileExpression(normalized);

  return {
    source: src,
    normalized,
    variables: Object.freeze(variables),
    evaluate: evaluateFn,
  };
}
