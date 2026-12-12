import { createHash } from "node:crypto";
import { parse, type Expression } from "acorn";

export const modes = [
  "DIRECT",
  "ROLE_SWITCH",
  "COLLABORATION",
  "HANDOFF",
  "WORKFLOW",
  "CLARIFY",
] as const;
export type Mode = (typeof modes)[number];
export type RouteInput = { mode: Mode; confidence: number; hasRole: boolean; needsTools: boolean };
export const builtinVersion = "0.1";
export const routerVersionPattern = /^(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,3})){1,2}$/;
export function sourceDigest(source: string) {
  return createHash("sha256").update(source).digest("hex");
}
type Scalar = string | number | boolean;
type Evaluate = (plan: RouteInput) => Scalar;
function invalid(): never {
  throw new Error("路由源码不符合插件格式");
}

// Compile a pure decision expression. Uploaded JavaScript never acquires host objects or executes in Node.
function expression(node: Expression, depth = 0): Evaluate {
  if (depth > 16) return invalid();
  const compile = (child: Expression) => expression(child, depth + 1);
  if (
    node.type === "Literal" &&
    (typeof node.value === "boolean" ||
      typeof node.value === "number" ||
      typeof node.value === "string")
  ) {
    const value = node.value;
    return () => value;
  }
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    !node.optional &&
    node.object.type === "Identifier" &&
    node.object.name === "plan" &&
    node.property.type === "Identifier"
  ) {
    const field = node.property.name;
    if (field === "mode" || field === "confidence" || field === "hasRole" || field === "needsTools")
      return (plan) => plan[field];
  }
  if (node.type === "ConditionalExpression") {
    const test = compile(node.test),
      yes = compile(node.consequent),
      no = compile(node.alternate);
    return (plan) => (test(plan) ? yes(plan) : no(plan));
  }
  if (node.type === "UnaryExpression" && node.operator === "!") {
    const arg = compile(node.argument);
    return (plan) => !arg(plan);
  }
  if (node.type === "LogicalExpression") {
    const left = compile(node.left),
      right = compile(node.right);
    if (node.operator === "&&") return (plan) => left(plan) && right(plan);
    if (node.operator === "||") return (plan) => left(plan) || right(plan);
  }
  if (node.type === "BinaryExpression" && node.left.type !== "PrivateIdentifier") {
    const left = compile(node.left),
      right = compile(node.right);
    switch (node.operator) {
      case "===":
        return (plan) => left(plan) === right(plan);
      case "!==":
        return (plan) => left(plan) !== right(plan);
      case "<":
        return (plan) => Number(left(plan)) < Number(right(plan));
      case "<=":
        return (plan) => Number(left(plan)) <= Number(right(plan));
      case ">":
        return (plan) => Number(left(plan)) > Number(right(plan));
      case ">=":
        return (plan) => Number(left(plan)) >= Number(right(plan));
    }
  }
  return invalid();
}
function returnsMode(node: Expression, depth = 0): boolean {
  if (depth > 16) return false;
  if (node.type === "ConditionalExpression")
    return returnsMode(node.consequent, depth + 1) && returnsMode(node.alternate, depth + 1);
  if (node.type === "Literal") return modes.some((mode) => mode === node.value);
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    !node.optional &&
    node.object.type === "Identifier" &&
    node.object.name === "plan" &&
    node.property.type === "Identifier" &&
    node.property.name === "mode"
  );
}
export function compileRouter(source: string) {
  if (source.length > 16000 || source.includes("\0")) return invalid();
  const { body } = parse(source, { ecmaVersion: 2022, sourceType: "module" });
  if (body.length !== 3) return invalid();
  let version = "",
    instructions = "",
    decide: Evaluate | undefined;
  for (const item of body) {
    if (item.type !== "ExportNamedDeclaration" || !item.declaration) return invalid();
    const decl = item.declaration;
    if (
      decl.type === "VariableDeclaration" &&
      decl.kind === "const" &&
      decl.declarations.length === 1
    ) {
      const variable = decl.declarations[0]!;
      if (
        variable.id.type !== "Identifier" ||
        variable.init?.type !== "Literal" ||
        typeof variable.init.value !== "string"
      )
        return invalid();
      if (variable.id.name === "version") version = variable.init.value;
      else if (variable.id.name === "instructions") instructions = variable.init.value.trim();
      else return invalid();
    } else if (
      decl.type === "FunctionDeclaration" &&
      decl.id?.name === "route" &&
      !decl.async &&
      !decl.generator &&
      decl.params.length === 1 &&
      decl.params[0]?.type === "Identifier" &&
      decl.params[0].name === "plan" &&
      decl.body.body.length === 1
    ) {
      const stmt = decl.body.body[0];
      if (stmt?.type !== "ReturnStatement" || !stmt.argument || !returnsMode(stmt.argument))
        return invalid();
      decide = expression(stmt.argument);
    } else return invalid();
  }
  if (!routerVersionPattern.test(version) || !instructions || instructions.length > 4000 || !decide)
    return invalid();
  const evaluate = decide;
  const route = (input: RouteInput): Mode => {
    const result = evaluate(input);
    if (!modes.some((mode) => mode === result)) return invalid();
    return result as Mode;
  };
  return { version, instructions, route, digest: sourceDigest(source) };
}
