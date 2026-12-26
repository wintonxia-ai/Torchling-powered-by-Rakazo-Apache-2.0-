import { resolve } from "node:path";
import { lingui } from "@lingui/vite-plugin";
import { expect, test } from "@playwright/test";
import { MockVisualStudioUpstream } from "@rakazo/adapters/visual-studio";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

const files = new Map<string, string | Buffer>();
const url = "http://127.0.0.1";
const previewUrl = "/api/v1/torchling/visual-studio/sessions/session_01/drafts/draft_01/preview";
const session = {
  sessionId: "session_01",
  title: "视觉方案",
  currentRoundNo: 1,
  stateVersion: 1,
  status: "draft",
  previewUrl,
  scope: { scopeType: "bot_thread", threadId: "thread", botId: "bot" },
  cardMessageId: "message1",
  permissions: { canCreate: true, canView: true, canIterate: true, canApprove: true },
  busy: false,
  versions: [
    {
      roundNo: 1,
      draftId: "draft_01",
      previewUrl,
      updatedBy: "Alex",
      updatedAt: "2026-12-25T00:00:00Z",
    },
  ],
  references: [{ refId: "sample_01", title: "山景", elements: [{ id: "sky", label: "天空" }] }],
};
test.beforeAll(async () => {
  test.setTimeout(240000);
  const result = await build({
    configFile: false,
    plugins: [babel({ plugins: ["@lingui/babel-plugin-lingui-macro"] }), lingui(), tailwindcss()],
    build: { write: false, rollupOptions: { input: resolve("e2e/visual-v41-probe.tsx") } },
    logLevel: "error",
  });
  let html = '<meta charset="UTF-8"><div id="root"></div>';
  for (const output of Array.isArray(result) ? result : [result]) {
    if (!("output" in output)) continue;
    for (const item of output.output) {
      if (item.type === "asset") {
        files.set(`/${item.fileName}`, Buffer.from(item.source));
        if (item.fileName.endsWith(".css"))
          html += `<link rel="stylesheet" href="/${item.fileName}">`;
      } else {
        files.set(`/${item.fileName}`, item.code);
        if (item.isEntry) html += `<script type="module" src="/${item.fileName}"></script>`;
      }
    }
  }
  files.set("/", html);
  const mock = new MockVisualStudioUpstream();
  const id = await mock.create({});
  const first = await mock.iterate(id, { baseRoundNo: 0 }, "first");
  files.set(previewUrl, (await mock.preview(id, first.draft_id, "preview")).bytes);
  const receipt = await mock.approve(id, { expected_round_no: 1, defer_cleanup: true }, "approval");
  files.set("final", (await mock.download(id, "final")).bytes);
  await mock.commitCleanup(id, receipt.cleanup_token);
  await expect(mock.preview(id, first.draft_id, "preview")).rejects.toThrow();
});
for (const [width, height] of [
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1600],
  [390, 844],
] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`visual companion ${width} ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.route("**/*", (route) => {
        const target = new URL(route.request().url());
        if (target.origin !== url) return route.abort();
        const name = target.pathname;
        if (name === "/api/v1/torchling/visual-studio/sessions/session_01")
          return route.fulfill({ json: session });
        if (name === previewUrl) {
          if (route.request().headers()["x-rakazo-space-id"] !== "space") return route.abort();
          return route.fulfill({
            body: files.get(name),
            contentType: "image/png",
            headers: { "X-Torchling-Asset-Tier": "draft-720p-watermarked" },
          });
        }
        const body = files.get(name);
        if (!body) return route.abort();
        return route.fulfill({
          body,
          contentType:
            name === "/" ? "text/html" : name.endsWith(".css") ? "text/css" : "text/javascript",
        });
      });
      page.on("pageerror", (error) => console.error(error.message));
      await page.goto(url);
      await page.evaluate((mode) => {
        document.documentElement.classList.toggle("dark", mode === "dark");
        document.documentElement.dataset.theme = mode;
      }, theme);
      await page.getByTestId("visual-studio-open-pane").click();
      const pane = page.getByTestId("visual-companion-pane");
      await expect(pane).toBeVisible();
      await expect(pane.locator("iframe,textarea")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const frame = page.getByTestId("visual-canvas-frame");
      await expect(frame.locator("img")).toHaveJSProperty("naturalWidth", 1280);
      if (width === 390) {
        expect((await page.getByTestId("workbench-companion-modal").boundingBox())!.width).toBe(
          390,
        );
        await expect(page.getByTestId("visual-freehand-toolbar")).toHaveCount(0);
        await page.getByText("素材与元素库").click();
        await page.getByTestId("visual-element-sky").getByRole("button").nth(1).click();
        await expect(page.getByTestId("visual-mobile-return")).toContainText("已选 1 项");
      } else {
        await expect(page.getByTestId("details")).toHaveCount(0);
        await expect(page.getByTestId("directory")).toHaveCount(width < 1920 ? 0 : 1);
        const box = await pane.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(
          width === 1280 ? 720 : width === 1440 ? 800 : 960,
        );
        const bounds = (await frame.boundingBox())!;
        if (width === 1920)
          expect(
            (bounds.width * bounds.height) / (box!.width * box!.height),
          ).toBeGreaterThanOrEqual(0.55);
        if (width === 2560) expect(bounds.width).toBeLessThanOrEqual(1280);
        if (width === 1280) {
          await page.getByTestId("companion-expand-directory").click();
          await expect(page.getByTestId("companion-directory-overlay")).toBeVisible();
          await page.keyboard.press("Escape");
        }
        await page.getByTestId("visual-canvas").click();
        await expect(page.getByTestId("companion-draft-tray")).toBeVisible();
        expect(
          (await page.getByTestId("companion-draft-tray").boundingBox())!.height,
        ).toBeLessThanOrEqual(height <= 760 ? 40 : 76);
      }
      await page.screenshot({ path: info.outputPath("layout.png") });
      if (width === 390) {
        await page.getByTestId("visual-mobile-return").click();
        await expect(page.getByRole("textbox", { name: "修改要求" })).toBeFocused();
      } else {
        await page.getByRole("button", { name: "收起画板" }).click();
        await expect(page.getByTestId("directory")).toBeVisible();
      }
    });
  }
}

const disk = "33333333-3333-4333-8333-333333333333";
const finalId = "11111111-1111-4111-8111-111111111111";
const diskUrl = `/api/v1/torchling/file-spaces/read?space=${disk}&id=${finalId}&preview=1`;
const docUrl = `/api/v1/torchling/doc-stream/${finalId}/content?rev=rev1`;
const retired = previewUrl.replace("session_01", "session_02");
for (const width of [1280, 390])
  for (const theme of ["light", "dark"])
    for (const scope of ["personal", "group"]) {
      test(`gallery ${scope} ${width} ${theme}`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 720 });
        const archived = files.get("final")!;
        const token = "t".repeat(43);
        let reads = 0;
        let revoked = false;
        await page.routeWebSocket("**/documents/ws", (ws) => {
          ws.onMessage((data) => {
            const message = JSON.parse(String(data));
            ws.send(JSON.stringify({ type: "subscribed", topic: message.topic, docId: finalId }));
          });
        });
        await page.route("**/*", (route) => {
          const target = new URL(route.request().url());
          if (target.origin !== url) return route.abort();
          const name = target.pathname;
          const headers = route.request().headers();
          if (name === retired)
            return route.fulfill({ status: 410, json: { code: "PREVIEW_GONE" } });
          if (name === previewUrl && headers["x-rakazo-space-id"] === "space")
            return route.fulfill({
              body: files.get(name),
              contentType: "image/png",
              headers: { "X-Torchling-Asset-Tier": "draft-720p-watermarked" },
            });
          if (
            name === "/api/v1/torchling/file-spaces/catalog" &&
            scope === "personal" &&
            headers["x-rakazo-space-id"] === "space"
          )
            return route.fulfill({
              json: {
                spaces: [{ id: disk, kind: "private", authority: true, permission: "manage" }],
              },
            });
          if (
            name === `/api/v1/torchling/documents/${finalId}/tickets` &&
            scope === "group" &&
            headers["x-rakazo-space-id"] === "space"
          )
            return route.fulfill({
              json: {
                ok: true,
                ticket: {
                  ticketId: "ticket",
                  docId: finalId,
                  revisionId: "rev1",
                  revisionNo: 1,
                  etag: "rev1",
                  derivedPerm: "read",
                  ext: "png",
                  sizeBytes: archived.length,
                  detectedMime: "image/png",
                  security_state: "verified",
                  scopeToken: token,
                  userAclEpoch: 1,
                  globalAclEpoch: 1,
                  expiresAt: new Date(Date.now() + 120000).toISOString(),
                  contentUrl: docUrl,
                  annotationsUrl: docUrl.replace("content", "annotations"),
                  wsRevokeChannel: {
                    topic: `doc.acl:org:${finalId}:user:login`,
                    subscriptionToken: "fixture",
                  },
                },
              },
            });
          const path = name + target.search;
          if (
            (scope === "personal" && path === diskUrl) ||
            (scope === "group" && path === docUrl && headers.authorization === `Bearer ${token}`)
          ) {
            reads++;
            if (revoked) return route.fulfill({ status: 403 });
            return route.fulfill({
              body: archived,
              contentType: "image/png",
              headers: { "Cache-Control": "private, no-store" },
            });
          }
          const body = files.get(name);
          if (!body || name === previewUrl) return route.abort();
          return route.fulfill({
            body,
            contentType:
              name === "/" ? "text/html" : name.endsWith(".css") ? "text/css" : "text/javascript",
          });
        });
        await page.goto(`${url}/?gallery=${scope}`);
        await page.evaluate((mode) => {
          document.documentElement.classList.toggle("dark", mode === "dark");
          document.documentElement.dataset.theme = mode;
          document.documentElement.dataset.torchlingWorkspace = "";
        }, theme);
        expect(await page.evaluate(async (path) => (await fetch(path)).status, retired)).toBe(410);
        const cards = page.getByTestId("visual-studio-card");
        const thumb = page.getByTestId("visual-studio-card-thumb");
        await expect(thumb.nth(0)).toHaveJSProperty("naturalWidth", 1280);
        await expect(thumb.nth(1)).toHaveJSProperty("naturalWidth", 1920);
        expect(reads).toBe(1);
        await expect(thumb.nth(1)).toHaveAttribute(
          "src",
          scope === "personal" ? diskUrl : /^blob:/,
        );
        const metrics = await cards.evaluateAll((items) =>
          items.map((item) => {
            const rect = item.getBoundingClientRect();
            const picture = item.querySelector("img")!.getBoundingClientRect();
            return {
              width: rect.width,
              height: rect.height,
              imageWidth: picture.width,
              imageHeight: picture.height,
              overflow: item.scrollWidth - item.clientWidth,
              buttonsFit: Array.from(item.querySelectorAll("button")).every(
                (btn) => btn.scrollWidth <= btn.clientWidth,
              ),
            };
          }),
        );
        expect(metrics).toHaveLength(2);
        for (const box of metrics) {
          expect(box.width).toBeGreaterThanOrEqual(width === 390 ? 360 : 440);
          expect(box.width).toBeLessThanOrEqual(Math.min(500, width));
          expect(box.imageWidth).toBeGreaterThanOrEqual(box.width - 3);
          expect(box.imageHeight).toBeLessThanOrEqual(320);
          expect(box.overflow).toBe(0);
          expect(box.buttonsFit).toBe(true);
        }
        const launcher = page.getByRole("button", { name: "发起视觉会话" });
        await launcher.click({ trial: true });
        const hit = (await launcher.boundingBox())!;
        const bar = (await page.getByTestId("composer-bar").boundingBox())!;
        expect(hit.y + hit.height).toBeLessThanOrEqual(bar.y);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        expect(overflow).toBe(0);
        const evidence = {
          width,
          theme,
          scope,
          metrics,
          overflow,
          paletteGap: bar.y - hit.y - hit.height,
          archivedPixels: 1920,
          reads,
        };
        console.log("VISUAL_EVIDENCE", JSON.stringify(evidence));
        await page.screenshot({
          path: info.outputPath(`gallery-${scope}-${width}-${theme}.png`),
          fullPage: true,
        });
        revoked = true;
        await page.reload();
        await expect(page.getByText("终版暂时无法预览")).toBeVisible();
        await expect(cards.nth(1).locator("img")).toHaveCount(0);
      });
    }
