// src/core/expr/evaluate.ts — T3.1 表达式求值闭包
// 返回 number（含 NaN / ±Infinity）就原样返回——渲染层靠 ±Infinity 判断点；
// mathjs 对 ln(-1) 返回 Complex 类型、非 number → NaN；缺变量/求值异常 → NaN。全程不抛错。
// core 中仅 core/expr/ 允许 import mathjs。
import { parse as mathParse } from 'mathjs';

/** 编译 normalized 表达式，返回求值闭包（任何异常/非法结果一律返回 NaN，不抛错） */
export function compileExpression(
  normalized: string,
): (vars: Readonly<Record<string, number>>) => number {
  const compiled = mathParse(normalized).compile();
  return (vars: Readonly<Record<string, number>>): number => {
    try {
      // 'ln' 不是 mathjs v14 内置函数（DATA.md §1.1 白名单含 ln），以作用域别名映射为自然对数；
      // ln(-1) → Math.log(-1) = NaN（不抛错，符合 EX-05）。
      const r = compiled.evaluate({ ...vars, ln: Math.log });
      return typeof r === 'number' ? r : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };
}
