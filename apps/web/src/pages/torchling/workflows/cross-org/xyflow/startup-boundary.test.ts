import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseSync } from "@babel/core";
import { expect, test } from "vitest";

const webSrc = resolve(import.meta.dirname, "../../../../..");
const xyflow = /^@xyflow\/react(?:\/|$)/;

test("the workflow entry defers the studio and keeps XYFlow out of static imports", () => {
  const source = readFileSync(resolve(import.meta.dirname, "../../index.tsx"), "utf8");
  const ast = parseSync(source, {
    configFile: false,
    babelrc: false,
    parserOpts: { plugins: ["typescript", "jsx"] },
  });
  expect(ast).toBeTruthy();
  for (const statement of ast?.program.body ?? []) {
    if (
      statement.type === "ImportDeclaration" ||
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportAllDeclaration"
    ) {
      const module = statement.source?.value;
      if (!module) continue;
      expect(module).not.toMatch(xyflow);
      expect(module).not.toMatch(/\/CrossOrgWorkflowStudio(?:\.tsx)?$/);
    }
  }
  expect(source).toMatch(
    /lazyComponent\(\s*\(\)\s*=>\s*import\(["']\.\/cross-org\/CrossOrgWorkflowStudio["']\)/,
  );
});

test.each(["styles.css", "shell-v3/workspace.css", "../../../packages/ui-web/src/styles.css"])(
  "%s keeps XYFlow styles behind the canvas boundary",
  (file) => {
    const css = readFileSync(resolve(webSrc, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/@import\s*(?:url\(\s*)?["']?~?@xyflow\/react(?=\/|["')\s;])/i);
  },
);
