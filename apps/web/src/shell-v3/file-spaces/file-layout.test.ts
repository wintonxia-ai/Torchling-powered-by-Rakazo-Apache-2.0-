import { createRequire } from "node:module";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
const widths = [390, 1280, 1440, 1920, 2560] as const;

function pageHtml(fill: boolean) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;}
body{display:flex;height:100vh;}
.rail{width:68px;flex-shrink:0;}
.shell{display:flex;flex:1;min-width:0;height:100%;}
.side{width:256px;flex-shrink:0;}
.main{display:flex;flex:1;min-width:0;flex-direction:column;}
.list{box-sizing:border-box;padding:0 16px;width:100%;${fill ? "" : "max-width:768px;"}}
.row{display:flex;gap:12px;align-items:center;border-bottom:1px solid #ddd;padding:8px;}
.name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.preview{display:flex;align-items:center;gap:4px;padding:10px;width:100%;box-sizing:border-box;}
.title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.btn{min-width:32px;min-height:32px;height:32px;padding:0 8px;}
@media (max-width:767px){.side{display:none;}}
</style></head><body>
<nav class="rail"></nav>
<div class="shell">
  <aside class="side"></aside>
  <main class="main">
    <div class="list" data-file-pane-list="">
      <div class="row"><span class="name" id="file">[QA-E2E-20261225]项目启动会议纪要-最终版.torchdoc</span></div>
    </div>
    <header class="preview" id="preview">
      <span class="title">[QA-E2E-20261225]项目启动会议纪要-最终版.torchdoc</span>
      <button class="btn" id="more">更多工具</button>
      <button class="btn" id="close">关闭</button>
    </header>
  </main>
</div>
</body></html>`;
}

async function measure(fill: boolean) {
  const browser = await chromium.launch();
  const rows: { width: number; leftover: number; overflowX: number; listRight: number }[] = [];
  try {
    for (const width of widths) {
      const page = await browser.newPage({
        viewport: { width, height: width >= 1600 ? 1600 : width === 390 ? 844 : 1080 },
      });
      await page.setContent(pageHtml(fill), { waitUntil: "load" });
      const metrics = await page.evaluate(() => {
        const list = document.querySelector("[data-file-pane-list]")!.getBoundingClientRect();
        const root = document.documentElement;
        const buttons = [...document.querySelectorAll<HTMLElement>("#preview .btn")];
        return {
          leftover: (window.innerWidth - list.right) / window.innerWidth,
          overflowX: Math.max(0, root.scrollWidth - root.clientWidth),
          listRight: list.right,
          minHit: Math.min(
            ...buttons.map((b) =>
              Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height),
            ),
          ),
        };
      });
      rows.push({ width, ...metrics });
      if (width === 390) {
        expect(metrics.minHit).toBeGreaterThanOrEqual(32);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  return rows;
}

it("records the old 768px list cap leftover on 1920 and 2560", async () => {
  const rows = await measure(false);
  const wide = Object.fromEntries(rows.map((row) => [row.width, row]));
  expect(wide[1920]!.leftover).toBeGreaterThan(0.4);
  expect(wide[2560]!.leftover).toBeGreaterThan(0.4);
});

it("fills the micro-disk list so leftover stays within 25% and overflowX stays 0", async () => {
  const rows = await measure(true);
  for (const row of rows) {
    expect(row.leftover).toBeLessThanOrEqual(0.25);
    expect(row.overflowX).toBe(0);
    expect(row.listRight).toBeGreaterThan(0);
  }
});
