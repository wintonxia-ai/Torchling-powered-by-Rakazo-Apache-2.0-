import assert from "node:assert/strict";
import { mkdtemp, readFile, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  cacheKey,
  cacheLimit,
  evictionPlan,
  GiB,
  pressure,
  roomFits,
  withCadSlot,
} from "./collab-guard.mjs";
import { replay, trace } from "./collab-pressure.mjs";

const read = (path) => readFile(new URL(`../../../${path}`, import.meta.url), "utf8");
test("watermarks fail closed, preserve the 28 GiB floor and recover in batches after a healthy minute", () => {
  const { windows, accepted } = replay(trace);
  assert.equal(accepted, false);
  assert.equal(windows[3].level, "hold");
  assert.equal(windows[4].accepted, false);
  assert.ok(windows[4].actions.includes("retire-idle"));
  assert.equal(windows[5].level, "drain");
  assert.equal(windows[6].level, "seal");
  assert.equal(windows[8].level, "hold");
  assert.equal(windows[9].level, "open");
  assert.equal(windows[9].office, true);
  for (const override of [
    { swap: 1 },
    { oomKills: 1 },
    { quota: cacheLimit + 1 },
    { available: NaN },
  ])
    assert.equal(pressure({ ...trace[0], ...override }).level, "seal");
  const request = {
    gate: { level: "open", batch: 4 },
    available: 32 * GiB,
    other: 28 * GiB,
    engine: "yjs",
    used: 0,
    measuredPeak: 512 * 2 ** 20,
    active: 1,
  };
  assert.ok(roomFits(request));
  assert.equal(roomFits({ ...request, used: 1 }), false);
  assert.equal(roomFits({ ...request, other: 29 * GiB }), false);
});
test("a shared slot rejects a second converter and releases on exit", async () => {
  const root = await mkdtemp(join(tmpdir(), "cad-fixture-"));
  try {
    await withCadSlot(
      () =>
        assert.rejects(
          withCadSlot(async () => {}, root),
          { code: "EEXIST" },
        ),
      root,
    );
    assert.equal(await withCadSlot(async () => 42, root), 42);
  } finally {
    await rmdir(root);
  }
});
test("TTL and LRU never target active documents, reviews or recovery state", () => {
  const item = {
    kind: "derived",
    key: "stale",
    active: false,
    pinned: false,
    reproducible: true,
    bytes: 9,
    lastUsed: 1,
  };
  const entries = [
    item,
    { ...item, key: "active", active: true },
    { ...item, key: "review", kind: "candidate" },
    { ...item, key: "recovery", pinned: true },
  ];
  assert.deepEqual(evictionPlan(entries, 31 * 86400000).remove, ["stale"]);
  assert.equal(evictionPlan(entries, 10, 10).stop, true);
  const key = (org) => cacheKey("k".repeat(32), org, "doc", "rev", "f".repeat(64));
  assert.notEqual(key("a"), key("b"));
});
test("compose keeps both services off public ports and within their parent slice", async () => {
  const yaml = await read("infra/compose/docker-compose.collab.yml");
  assert.doesNotMatch(yaml, /ports:|DATABASE_URL|:latest/);
  assert.match(yaml, /internal: true/);
  assert.equal(yaml.match(/cgroup_parent: torchling-collab.slice/g).length, 2);
  assert.match(yaml, /mem_limit: 512m[\s\S]+cpus: "0.50"[\s\S]+oom_score_adj: 400/);
  assert.match(yaml, /mem_limit: 4608m[\s\S]+cpus: "4.00"[\s\S]+oom_score_adj: 500/);
  const fonts = JSON.parse(await read("infra/compose/collab-fonts.manifest.json"));
  for (const font of fonts.fonts) {
    assert.equal(font.license, "OFL-1.1");
    for (const hash of [font.sha256, font.licenseSha256]) assert.match(hash, /^[0-9a-f]{64}$/);
  }
});
test("both public proxies deny private callbacks and expose only the exact data upgrade", async () => {
  for (const path of [
    "infra/compose/Caddyfile.prod",
    "infra/compose/shanghai-web-deny.conf.example",
  ]) {
    const text = await read(path);
    assert.match(text, /403/);
    assert.match(text, /documents\/collab\/yjs/);
    const matcher = text.split("\n").find((line) => line.toLowerCase().includes("downloadfile"));
    const pattern = matcher.match(/\(\^\|\/\).+?\(.*?\$\)/)?.[0];
    assert.ok(pattern);
    const denied = new RegExp(pattern, "i");
    for (const route of [
      "/callback",
      "/DownloadFile/id",
      "/api/v1/torchling/documents/wopi/callback",
      "/command/test",
      "/internal/collab/yjs",
      "/internal/doc-collab/yjs/authenticate",
      "/internal/doc-collab/office/candidate",
    ])
      assert.ok(denied.test(route));
    assert.equal(denied.test("/api/v1/torchling/documents/collab/yjs"), false);
  }
});
