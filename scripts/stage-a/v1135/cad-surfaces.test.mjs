import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { env } from "node:process";
import test from "node:test";

const web = path.resolve(import.meta.dirname, "../../../apps/web");
const requireWeb = createRequire(path.join(web, "package.json"));
const { build } = requireWeb("esbuild");
const { chromium } = requireWeb("@playwright/test");
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const executablePath = env.CAD_BROWSER_PATH || (existsSync(edge) ? edge : undefined);
const source = (p) => readFileSync(path.join(web, "src", p), "utf8");
test("task inputs and deliveries use pinned links and all four gates remain lazy", () => {
  const task = source("pages/torchling/tasks/TaskDetail.tsx");
  for (const kind of ["work_order_input", "work_delivery_t32"])
    assert.match(task, new RegExp(`<TargetDocuments\\s+kind="${kind}"`));
  const links = source("components/doc-host/DocumentReferencesDrawer.tsx");
  assert.match(links, /revisionId: r\.pinnedRevisionId/);
  assert.match(links, /lazy\(\(\) =>\s*import\("\.\/DocumentHostModal"/);
  assert.match(source("shell-v3/MailKeepAlive.tsx"), /if \(attachment && preview\)/);
  assert.match(source("shell-v3/file-spaces/FilePane.tsx"), /preview && \(\s*<DocumentHostModal/);
  const chat = source("components/rich-preview/RichFilePreviewModal.tsx");
  assert.match(chat, /open && <RichFilePreviewModal/);
  assert.doesNotMatch(chat, /webgl|createObjectURL|\bWorker\b|<canvas|\.wasm|fetch\(/i);
});

const fixture = `
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {FilePane} from "./shell-v3/file-spaces/FilePane";
import {TargetDocuments} from "./components/doc-host/DocumentReferencesDrawer";
import {FileCard} from "./components/rich-preview/RichFilePreviewModal";
import {Confirm} from "./shell-v3/MailKeepAlive";
const rows=["dxf","dwg","step","stp","iges","igs","ifc","vsdx","eml","msg","7z","rar","mpp"].map((ext,i)=>({name:"Fixture."+ext,size:31,id:String(i),docId:String(i),folder:false,media:"application/octet-stream"}));
const root=createRoot(document.getElementById("root"));
const signal=new AbortController().signal;
const noop=()=>{};
function render(mode){
 root.render(<QueryClientProvider client={new QueryClient()}>
 {mode==="mail"?<Confirm req={{type:"mail.saveAttachment",requestId:"r",threadId:"t",messageId:"m",payload:{name:"example.dwg",attachmentId:"a"}}} done={noop} space="s" identity="test" signal={signal} invalidate={noop} />:
 mode==="disk"?<FilePane page={{rows}} space={{id:"s",kind:"private",permission:"read",name:"test"}} view="" parent={null} request={noop} open={noop} refresh={noop} denied={noop}/>:
 mode==="task"?<><TargetDocuments id="a" kind="work_order_input" space="s"/><TargetDocuments id="b" kind="work_delivery_t32" space="s" batch={2} version={1}/></>:
 <div id="feed">{Array.from({length:8},(_,i)=>rows.map(row=><FileCard key={row.id+"-"+i} {...row}/>))}</div>}
 </QueryClientProvider>);
}
window.showSurface=render;
render("chat");
`;
// Only unrelated navigation and session services are substituted. Browser requests
// are intercepted in process, including HTML and all script/asset requests.
async function surfaceBundle() {
  const result = await build({
    stdin: { resolveDir: path.join(web, "src"), contents: fixture, loader: "tsx" },
    loader: { ".css": "empty" },
    write: false,
    bundle: true,
    format: "esm",
    splitting: true,
    platform: "browser",
    jsx: "automatic",
    outdir: path.join(web, "probe"),
    minify: true,
    define: {
      "env.NODE_ENV": '"production"',
      "import.meta.env.RAKAZO_PREVIEW_ORIGIN": '""',
    },
    plugins: [
      {
        name: "offline-fixtures",
        setup(builder) {
          builder.onLoad({ filter: /MailKeepAlive\.tsx$/ }, ({ path: file }) => ({
            contents: `${readFileSync(file, "utf8")}\nexport { Confirm };`,
            loader: "tsx",
          }));
          builder.onResolve(
            { filter: /DocumentHostModal$|\/adapters\/|\/ConnectedPage$/ },
            ({ kind, path: p }) =>
              kind === "dynamic-import" ? { path: p, namespace: "lazy" } : undefined,
          );
          builder.onLoad({ filter: /.*/, namespace: "lazy" }, () => ({
            contents:
              "window.premature++;export const DocumentHostModal=()=>null; export const ConnectedPage=()=>null;export default ()=>null;",
          }));
          builder.onResolve(
            {
              filter:
                /\/(?:navigation-cache|workspace-context|BotDriveAccess|torchlink\/slots|connected\/model|lib\/query\/rpc)$/,
            },
            ({ path: p }) => ({ path: p, namespace: "fixture" }),
          );
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents:
              "export const useNavigationAccess=()=>{},useWorkspace=()=>{},MailSlot=()=>null,SpaceMembers=()=>null,isoDay=()=>{},recheckSessionOnUnauthorized=()=>{},withSpaceHeaders=()=>{};",
          }));
        },
      },
    ],
  });
  return new Map(result.outputFiles.map((f) => [`/${path.basename(f.path)}`, f.text]));
}
test("render, scroll, switch disk layout and open mail without an early worker, GPU, document or asset read", async () => {
  const bundle = await surfaceBundle();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({
      serviceWorkers: "block",
      viewport: { width: 1080, height: 720 },
    });
    const events = [],
      errors = [];
    page.on("pageerror", (error) => {
      console.log(error.message);
      errors.push(error.message);
    });
    const cssDir = path.join(web, "dist/assets");
    const css = existsSync(cssDir) && readdirSync(cssDir).find((f) => /^index-.*\.css$/.test(f));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url()),
        p = url.pathname;
      events.push(p);
      if (p === "/")
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="zh-CN" data-theme="light"><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><div id="root"></div><script type="module" src="/stdin.js"></script></html>',
        });
      if (p === "/styles.css")
        return route.fulfill({
          contentType: "text/css",
          body: css ? readFileSync(path.join(cssDir, css), "utf8") : "",
        });
      if (bundle.has(p))
        return route.fulfill({ contentType: "text/javascript", body: bundle.get(p) });
      if (p.endsWith("/references"))
        return route.fulfill({
          json: {
            references: [
              {
                docId: "doc",
                referenceId: "f",
                targetId: url.searchParams.get("targetId"),
                targetKind: url.searchParams.get("targetKind"),
                pinnedRevisionId: "rev",
                pinnedRevisionNo: 1,
                batchNo: 2,
                businessVersion: 1,
              },
            ],
          },
        });
      if (p.endsWith("/catalog")) return route.fulfill({ json: { spaces: [] } });
      if (p.endsWith("/attachment-preview"))
        return route.fulfill({ status: 415, json: { code: "AUTHORIZED_TRANSFER_REQUIRED" } });
      return route.abort();
    });
    await page.addInitScript(() => {
      window.premature = 0;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (name, ...args) {
        if (name.includes("webgl")) window.premature++;
        return original.call(this, name, ...args);
      };
      window.Worker = new Proxy(window.Worker, {
        construct() {
          window.premature++;
          throw Error("unexpected worker");
        },
      });
    });
    await page.goto("https://preview.invalid/");
    page.setDefaultTimeout(5000);
    await page.locator("#feed button").last().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.showSurface("disk"));
    await page.getByRole("button", { name: "大缩略图" }).click();
    await page.getByText("Fixture.ifc", { exact: true }).waitFor();
    await page.evaluate(() => window.showSurface("task"));
    await page.getByText(/任务交付.*第/).waitFor();
    await page.getByText(/任务输入.*第/).waitFor();
    await page.evaluate(() => window.showSurface("mail"));
    const open = page.getByRole("button", { name: "仅预览" });
    await open.waitFor();
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.premature), 0);
    assert.deepEqual(
      events.filter(
        (p) =>
          !["/", "/styles.css", "/stdin.js", "/favicon.ico"].includes(p) &&
          !p.endsWith("/references") &&
          !p.endsWith("/catalog") &&
          !/^\/chunk-.*\.js$/.test(p),
      ),
      [],
    );
    assert.equal(
      events.filter((p) => p.startsWith("/chunk-")).length,
      (bundle.get("/stdin.js").match(/from"\.\/chunk-[^"]+\.js"/g) ?? []).length,
    );
    console.log("before click", events);
    await open.click();
    await page.getByText("此附件需要经授权转存到微盘后再打开。").waitFor();
    assert.equal(events.filter((p) => p.endsWith("/attachment-preview")).length, 1);
    assert.equal(
      events.some((p) => /doc-stream|cad-assets|file-preview|\/content$/.test(p)),
      false,
    );
    assert.equal(await page.evaluate(() => window.premature), 0);
    if (env.CAD_REVIEW_SCREENSHOT)
      await page.screenshot({ path: env.CAD_REVIEW_SCREENSHOT, animations: "disabled" });
  } finally {
    await browser.close();
  }
});

test("cold V3 startup fetches no engineering modules or isolated assets", async () => {
  const dist = path.join(web, "dist"),
    index = path.join(dist, "index.html");
  assert.ok(existsSync(index), "Build the V3 candidate first");
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    const loaded = [],
      unexpected = [];
    await page.addInitScript(() => {
      window.graphics = 0;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (name, ...args) {
        if (name.includes("webgl")) window.graphics++;
        return original.call(this, name, ...args);
      };
    });
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (/(?:cad-assets|file-preview|\.wasm|dxf-parser|web-ifc|occt|noto-sans-sc)/i.test(file))
        unexpected.push(file);
      if (
        url.origin !== "https://cold.invalid" ||
        file.includes("..") ||
        !/^([a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.(?:css|html|js|woff2|svg|png|ico)$/.test(file) ||
        !existsSync(path.join(dist, file))
      )
        return route.abort();
      const body = readFileSync(path.join(dist, file));
      if (
        file.endsWith(".js") &&
        /torchling\.preview\.v2|dxf-worker|occt-import-js|cad-assets\//.test(body.toString())
      )
        unexpected.push(file);
      loaded.push(file);
      return route.fulfill({ path: path.join(dist, file) });
    });
    await page.goto("https://cold.invalid/", { waitUntil: "networkidle", timeout: 25000 });
    assert.ok(loaded.some((file) => /^assets\/index-.*\.js$/.test(file)) && loaded.length > 5);
    console.log("cold resources", loaded.length, "CAD hits", unexpected);
    assert.deepEqual(unexpected, []);
    assert.equal(await page.evaluate(() => window.graphics), 0);
  } finally {
    await browser.close();
  }
});
