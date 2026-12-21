import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename } from "node:path";

const prefix = new URL("./" + basename(tmpdir()), import.meta.url);
const files = new Map();
const output = () =>
  fs.writeFileSync(new URL(prefix.href + ".json"), JSON.stringify(Object.fromEntries(files)));
export default class Report {
  onTestRunStart(specs) {
    for (const s of specs) files.set(s.moduleId, { state: "listed" });
    output();
  }
  onTestModuleQueued(m) {
    files.set(m.moduleId, { state: "queued" });
  }
  onTestModuleStart(m) {
    files.set(m.moduleId, { state: "running" });
  }
  onTestModuleEnd(m) {
    const counts = { passed: 0, failed: 0, skipped: 0 },
      errors = [],
      reasons = [];
    for (const t of m.children.allTests()) {
      const r = t.result();
      counts[r.state] = (counts[r.state] ?? 0) + 1;
      if (r.state === "failed") {
        errors.push(t.fullName);
        reasons.push((r.errors ?? []).map((e) => e.message?.slice(0, 360)));
      }
    }
    files.set(m.moduleId, { state: m.state(), ...counts, errors, reasons });
    if (files.size > 100) output();
  }
  onTestRunEnd() {
    output();
  }
}
