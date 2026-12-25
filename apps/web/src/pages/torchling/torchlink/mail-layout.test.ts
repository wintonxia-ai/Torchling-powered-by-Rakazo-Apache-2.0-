import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));
const vendorCss = readFileSync(join(here, "../../../vendor/torchlink-mount/style.css"), "utf8");
const hostCss = readFileSync(join(here, "../../../shell-v3/workspace.css"), "utf8");
const fillCss = hostCss.slice(hostCss.indexOf("[data-mail-workspace]"));
const widths = [390, 1280, 1440, 1920, 2560] as const;

function pageHtml(fill: boolean) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;}
body{display:flex;height:100vh;}
.rail{width:68px;flex-shrink:0;}
${vendorCss}
${fill ? fillCss : ""}
</style></head><body>
<nav class="rail"></nav>
<div data-mail-workspace="" style="flex:1;min-width:0;display:flex;flex-direction:column;height:100%">
  <div class="torchlink-mount-root" data-torchling-theme="v3" style="flex:1;min-height:0;height:100%">
    <div class="grid grid-cols-1 md:grid-cols-[300px_1fr] lg:grid-cols-[232px_300px_1fr] xl:grid-cols-[232px_320px_1fr] min-h-0 h-full relative bg-[var(--background)] text-[var(--foreground)]">
      <nav class="hidden lg:flex" aria-label="邮件目录"></nav>
      <div>收件箱</div>
      <div class="flex h-full flex-col items-center justify-center text-center text-[var(--faint-foreground)] py-16" id="empty">
        <div class="text-sm font-medium text-[var(--muted-foreground)]">当前无可展示的邮件</div>
        <p class="mt-1 text-xs">尝试切换其他目录或更换搜索词。</p>
      </div>
    </div>
  </div>
</div>
</body></html>`;
}

async function measure(fill: boolean) {
  const browser = await chromium.launch();
  const rows: {
    width: number;
    leftover: number;
    overflowX: number;
    emptyRight: number;
    emptyWidth: number;
    textRight: number;
    textLeftover: number;
  }[] = [];
  try {
    for (const width of widths) {
      const page = await browser.newPage({
        viewport: { width, height: width >= 1600 ? 1600 : 1080 },
      });
      await page.setContent(pageHtml(fill), { waitUntil: "load" });
      const metrics = await page.evaluate(() => {
        const empty = document.querySelector("#empty")!.getBoundingClientRect();
        const text = document.querySelector("#empty > div")!.getBoundingClientRect();
        const root = document.documentElement;
        return {
          leftover: (window.innerWidth - empty.right) / window.innerWidth,
          overflowX: Math.max(0, root.scrollWidth - root.clientWidth),
          emptyRight: empty.right,
          emptyWidth: empty.width,
          textRight: text.right,
          textLeftover: (window.innerWidth - text.right) / window.innerWidth,
        };
      });
      rows.push({ width, ...metrics });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return rows;
}

it("records the empty-inbox reading pane share before host fill", async () => {
  const rows = await measure(false);
  const wide = Object.fromEntries(rows.map((row) => [row.width, row]));
  expect(wide[1920]!.textLeftover).toBeGreaterThan(0.3);
  expect(wide[2560]!.textLeftover).toBeGreaterThan(0.35);
});

it("fills the empty reading pane so leftover right whitespace stays within 25%", async () => {
  const rows = await measure(true);
  for (const row of rows) {
    expect(row.leftover).toBeLessThanOrEqual(0.25);
    expect(row.textLeftover).toBeLessThanOrEqual(0.25);
    expect(row.overflowX).toBe(0);
    expect(row.emptyWidth).toBeGreaterThan(0);
  }
});
