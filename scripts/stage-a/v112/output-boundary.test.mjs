import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { chromium } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))(
  "@playwright/test",
);
const origin = "https://app.example.test";
const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

// Run the actual Web/Electron component in an isolated Chromium renderer.
// Fulfil every allowed request in memory. No application server, network or account.
test("Markdown never schedules third-party resources, including during incremental rendering", async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL("../../../packages/chat-ui/src/", import.meta.url)),
      loader: "tsx",
      contents: `
    import {createRoot} from "react-dom/client";
    import {flushSync} from "react-dom";
    import {ChatMarkdown,LinkFaviconsContext,RemoteImagesContext,markRemoteImageLoaded} from "./markdown.web";
    const root=createRoot(document.getElementById("root"));
    const icons={load:async(origin)=>{window.lookups.push(origin);return {icon:null}}};
    window.lookups=[];
    window.paint=(text,streaming,previous)=> {
     markRemoteImageLoaded(previous);
     flushSync(()=>root.render(<RemoteImagesContext.Provider value={true}>
      <LinkFaviconsContext.Provider value={icons}>
       <ChatMarkdown streaming={streaming}>{text}</ChatMarkdown>
      </LinkFaviconsContext.Provider>
     </RemoteImagesContext.Provider>));
    };
   `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({
    channel:
      process.platform === "win32" && !existsSync(chromium.executablePath()) ? "msedge" : undefined,
  });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const external = [];
    const internal = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.pathname === "/")
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html><head><link rel="icon" href="data:,"></head><body><div id="root"></div></body></html>',
        });
      internal.push(url.pathname);
      return route.fulfill({ contentType: "image/png", body: Buffer.from(pixel, "base64") });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.addScriptTag({ content: outputFiles[0].text });
    assert.deepEqual(errors, []);
    const tracker = "https://unknown.example.test/pixel?d=fake";
    const sources = [
      `![chart](${tracker})`,
      `![chart][id]\n\n[id]: ${tracker}`,
      `- ![chart](${tracker})`,
      `| x |\n| --- |\n| ![chart](${tracker}) |`,
      `<img alt="chart" src="${tracker}">`,
      `![chart](${tracker.slice(0, -3)}`,
      `![chart](//unknown.example.test/x) [link](${tracker})`,
    ];
    for (const source of sources) {
      for (const streaming of [true, false]) {
        const state = await page.evaluate(
          async ([text, live, previous]) => {
            window.paint(text, live, previous);
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
            return {
              images: document.querySelectorAll('img,link[as="image"]').length,
              text: document.body.textContent,
            };
          },
          [source, streaming, tracker],
        );
        assert.equal(state.images, 0);
        assert.match(state.text, /chart/);
      }
    }
    assert.deepEqual(internal, []);
    await page.evaluate(
      ([data, previous]) =>
        window.paint(
          `![upload](/api/v1/attachments/a)\n\n![generated](/generated/g.png)\n\n![embedded](data:image/png;base64,${data})`,
          false,
          previous,
        ),
      [pixel, tracker],
    );
    await page.waitForFunction(
      () =>
        document.images.length === 3 &&
        Array.from(document.images).every((i) => i.complete && i.naturalWidth === 1),
      undefined,
      { timeout: 5000 },
    );
    assert.deepEqual(internal.sort(), ["/api/v1/attachments/a", "/generated/g.png"]);
    assert.deepEqual(await page.evaluate(() => window.lookups), []);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        renderer: browser.version(),
        frames: sources.length * 2,
        external: external.length,
        icons: 0,
        internal,
        decoded: 3,
      }),
    );
  } finally {
    await browser.close();
  }
});
