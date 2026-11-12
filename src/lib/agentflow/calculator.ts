/** Small arithmetic parser for the built-in calculator. It never evaluates JavaScript. */
export function calculateExpression(expression: string): string {
  if (expression.length > 200) throw new Error("Expression is too long");
  const tokens = expression.replace(/\s+/g, "").match(/(?:\d+(?:\.\d*)?|\.\d+)|[()+*/-]/g) ?? [];
  if (tokens.join("") !== expression.replace(/\s+/g, "")) throw new Error("Expression contains unsupported characters");
  let index = 0;
  function value(): number {
    const token = tokens[index++];
    if (token === "+") return value();
    if (token === "-") return -value();
    if (token === "(") {
      const result = sum();
      if (tokens[index++] !== ")") throw new Error("Missing closing parenthesis");
      return result;
    }
    if (!token || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) throw new Error("Expected a number");
    return Number(token);
  }
  function product(): number {
    let result = value();
    while (tokens[index] === "*" || tokens[index] === "/") {
      const operator = tokens[index++];
      const next = value();
      if (operator === "/" && next === 0) throw new Error("Division by zero");
      result = operator === "*" ? result * next : result / next;
    }
    return result;
  }
  function sum(): number {
    let result = product();
    while (tokens[index] === "+" || tokens[index] === "-") {
      const operator = tokens[index++];
      const next = product();
      result = operator === "+" ? result + next : result - next;
    }
    return result;
  }
  const result = sum();
  if (index !== tokens.length) throw new Error("Unexpected expression input");
  if (!Number.isFinite(result)) throw new Error("Result is not finite");
  return String(result);
}
