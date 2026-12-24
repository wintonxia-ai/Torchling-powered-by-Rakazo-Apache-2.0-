// @vitest-environment jsdom
import { expect, it } from "vitest";
import { sanitizeSvg } from "./svg";

it("reconstructs shapes and text without executable or external references", () => {
  const { source, width, height } = sanitizeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 48" onload="run()"><script>run()</script><foreignObject><body xmlns="http://www.w3.org/1999/xhtml">bad</body></foreignObject><animate attributeName="href" /><set/><image href="https://example.invalid/i"/><use href="#x"/><style>rect{fill:url(//example.invalid)}</style><rect width="10" height="12" onclick="go()" style="fill:red" fill="url(//example.invalid)" stroke="#abc"/><text x="1" y="9">中文 &amp; 2</text></svg>',
  );
  expect([width, height]).toEqual([96, 48]);
  expect(source).not.toMatch(
    /script|onload|onclick|animate|href|foreignObject|style|bad|url|example\.invalid/i,
  );
  expect(source).toContain('stroke="#abc"');
  expect(source).toContain("中文 &amp; 2");
});
it.each(["<!DOCTYPE svg>", "<!ENTITY x 'y'>", "<?xml-stylesheet href='x'?>"])(
  "refuses %s before parsing",
  (prefix) => {
    expect(() => sanitizeSvg(`${prefix}<svg xmlns="http://www.w3.org/2000/svg"/>`)).toThrow();
  },
);
it("bounds the raster target", () => {
  expect(
    sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="8192" height="4096"><circle r="1"/></svg>',
    ).width,
  ).toBe(4096);
});
