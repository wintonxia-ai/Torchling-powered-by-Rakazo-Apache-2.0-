import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(
  new URL("../../../../../qa/independent/round13-deep-detail-audit-20261214/", import.meta.url),
);
const guide = "全细节功能真人逐按钮操作实测排雷报告-20261214.md";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const tasks = {
  "personal-skills": "personal",
  "skill-roles": "role",
  router: "router",
  "ai-organizations": "org",
  "workflow-drafts": "flow",
  "company-bots/:bot/private-chat/specs": "spec",
};
const ws = { 155: "model", 569: "post", 575: "post", 1115: "publicModel", 1777: "project" };
function classify(route, method, line) {
  if (route === "/rpc/bots/update") return line === 768 ? "rename" : "profile";
  const prefix = "/api/v1/torchling/";
  assert(route.startsWith(prefix), "unexpected response route");
  const name = route.slice(prefix.length);
  if (name === "workspaces") return ws[line];
  if (name === "workflow-drafts" && method === "POST") return "saveFlow";
  return Object.hasOwn(tasks, name) ? tasks[name] : undefined;
}
export function audit() {
  const files = [],
    rows = [],
    references = [];
  const report = readFileSync(join(root, guide), "utf8");
  const reportLines = report.split(/\r?\n/);
  assert(reportLines.some((l) => /27/.test(l) && l.includes("500")));
  files.push({ path: guide, sha256: sha(report), lines: reportLines.length });
  for (const dir of readdirSync(root).filter((d) => /^R13-[a-f0-9]{6}$/.test(d))) {
    const a = dir === "R13-8e03a8";
    if (a || dir === "R13-cc824b") {
      const stepFile = `${dir}/steps.jsonl`;
      const steps = readFileSync(join(root, stepFile), "utf8");
      const all = steps.split(/\r?\n/);
      files.push({ path: stepFile, sha256: sha(steps), lines: all.filter(Boolean).length });
      const anchors = a
        ? [384, 386, 629, 632, 636, 1546, 1552, 1577, 1587, 1590]
        : [67, 75, 93, 120, 235, 303, 306, 437, 440, 443, 446, 602];
      for (const n of anchors) {
        const step = JSON.parse(all[n - 1]);
        assert.equal(step.n, n);
        references.push({
          step: (a ? "A" : "B") + n,
          file: stepFile,
          line: n,
          debug: /\/w\/manage\/debug(?:$|[?#])/.test(step.url),
        });
      }
    }
    for (const name of readdirSync(join(root, dir)).filter((n) =>
      /^(network|http|responses?)\.jsonl$/.test(n),
    )) {
      const source = readFileSync(join(root, dir, name), "utf8");
      const file = `${dir}/${name}`;
      const logs = source.split(/\r?\n/);
      files.push({ path: file, sha256: sha(source), lines: logs.filter(Boolean).length });
      for (const [index, s] of logs.entries()) {
        if (!s.trim()) continue;
        const r = JSON.parse(s),
          status = Number(r.httpStatus ?? r.status);
        const extra = a
          ? [515, 517, 553, 557, 558, 2102, 2104]
          : [110, 111, 562, 761, 762, 763, 764, 765, 880, 881, 882];
        if (name === "network.jsonl" && extra.includes(index + 1)) {
          assert(
            [
              "/api/v1/torchling/governance/appointments",
              "/api/v1/torchling/bot-debug",
              "/api/v1/torchling/workflow-drafts",
              "/rpc/usage/breakdown",
            ].includes(r.path),
          );
          assert(
            ["GET", "POST"].includes(r.method) &&
              [200, 403].includes(status) &&
              Number.isInteger(r.idx),
          );
          references.push({
            file,
            line: index + 1,
            method: r.method,
            route: r.path,
            status,
            step: (a ? "A" : "B") + r.idx,
          });
        }
        if (status !== 500 && !(r.path === "/rpc/bots/update" && status >= 400)) continue;
        const method = r.method;
        assert(["POST", "GET"].includes(method));
        const route = r.path
          .split(/[?#]/)[0]
          .replace(
            /\/company-bots\/[^/]+\/private-chat\/specs$/,
            "/company-bots/:bot/private-chat/specs",
          );
        const line = index + 1,
          group = name === "http.jsonl" ? "mirror" : dir === "R13-8e03a8" ? "main" : "extra";
        rows.push({
          file,
          line,
          group,
          step: Number.isInteger(r.idx) ? r.idx : null,
          method,
          route,
          status,
          stamp: Date.parse(r.t),
        });
      }
    }
  }
  for (const r of rows.filter((x) => x.group === "mirror")) {
    const matches = rows.filter(
      (m) =>
        m.group === "main" &&
        m.route === r.route &&
        m.method === r.method &&
        m.status === r.status &&
        Math.abs(m.stamp - r.stamp) <= 1,
    );
    assert.equal(matches.length, 1);
    r.mirrorOf = matches[0].line;
  }
  for (const r of rows) {
    delete r.stamp;
    r.action = classify(r.route, r.method, r.mirrorOf ?? r.line);
    assert(r.action, "unclassified route");
  }
  rows.sort(
    (a, b) =>
      ["main", "extra", "mirror"].indexOf(a.group) - ["main", "extra", "mirror"].indexOf(b.group) ||
      a.line - b.line,
  );
  assert.deepEqual(
    ["main", "extra", "mirror"].map(
      (g) => rows.filter((r) => r.group === g && r.status === 500).length,
    ),
    [27, 7, 5],
  );
  assert.equal(rows.filter((r) => r.status === 403).length, 2);
  return { files, rows, references };
}
