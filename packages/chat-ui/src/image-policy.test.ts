import { expect, it } from "vitest";
import { filterMarkdownImages, markdownImageSource, sameImageOrigin } from "./image-policy";

const origin = "https://app.example.test";

it.each([
  "https://outside.example.test/attachments/a",
  "https://app.example.test.outside.example.test/images/a",
  "https://user@app.example.test/images/a",
  "https://app.example.test:444/images/a",
  "http://app.example.test/images/a",
  "//app.example.test/images/a",
  "/\\outside.example.test/images/a",
  "/uploads/a/../redirect",
  "/uploads/%2e%2e/redirect",
  "/redirect?to=https://outside.example.test",
  "/images/a?redirect=bad",
  "/images/a.svg",
  "data:image/png;base64,PHN2Zz4=",
  "data:image/svg+xml;base64,PHN2Zz4=",
  "file:///images/a",
])("does not turn %s into an image source", (url) => {
  expect(markdownImageSource(url, origin)).toBeUndefined();
});
it("requires a trusted origin even for an internal-looking absolute URL", () => {
  expect(markdownImageSource(`${origin}/uploads/a.png`, null)).toBeUndefined();
  expect(sameImageOrigin("https://outside.example.test", origin)).toBeUndefined();
});
it("leaves code and authorized media intact while resolving references in a table", () => {
  const code = "`![code](https://outside.example.test/a)`";
  const safe = "![internal](/api/v1/pages/shared/example/images/abc)";
  const table = "| x |\n| - |\n| ![label][ref] |";
  const result = filterMarkdownImages(
    [code, safe, table, "[ref]: https://outside.example.test/a"].join("\n\n"),
    origin,
  );
  expect(result).toContain(code);
  expect(result).toContain(safe);
  expect(result).toContain("| label |");
  expect(result).not.toContain("[ref]");
});
it("does not let replacement labels become another Markdown image", () => {
  const source = "![![inner](https://outside.example.test/i)](https://outside.example.test/o)";
  expect(filterMarkdownImages(source, origin)).toBe("inner");
});

it("decodes only the real HTML image label, including in tables", () => {
  expect(filterMarkdownImages('<img title="1 > 0" alt="Chart">', origin)).toBe("Chart");
  expect(filterMarkdownImages('<img title="alt=example" alt="chart &amp; graph">', origin)).toBe(
    "chart \\& graph",
  );
});
it("drops unresolved and incomplete references before native parsing", () => {
  expect(filterMarkdownImages("![chart][key]", origin)).toBe("chart");
  expect(filterMarkdownImages("![chart][ke", origin)).toBe("chart");
});
