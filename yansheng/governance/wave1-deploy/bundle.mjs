import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { check } from "../wave1/acl/local.mjs";

export const sha = (data) => createHash("sha256").update(data).digest("hex");
export const frozen = "d60dd26135694ae823051ef5c5db91046f317084ee729aac8a2ee1e0bf9673a8";
const files = {
  "order.json": "fc41a4bdde77cb093487dc30d168277dcd91fecee7efeba35b89b825be3a5aac",
  "sql/gate.sql": "560c87fdec69799091838b9b93af33125a813695d2e65ecbfa1d0700277db6e1",
  "sql/00-queue.sql": "37fdd44844978fca77ef74906ccca61b3a2b5b2850127216af0abac75e55aadb",
  "sql/catalog.sql": "d75f405bdff2906208996fb38e3ad140092d6e76b9d70b8c602def3e4a9aa9ae",
};

// Bind this rollout to its six independent payloads and pinned helper dependencies.
// No migration or queue code from the clone runner is evaluated by the launcher.
function checked(file, expected) {
  const bytes = readFileSync(new URL(file, import.meta.url));
  check(sha(bytes) === expected, "mismatched deployment input");
  return bytes.toString("utf8");
}
export function loadBundle() {
  const main = checked("../wave1/SHA256SUMS", frozen);
  for (const name of [
    "acl/local.mjs",
    "acl/reviewed-sources.mjs",
    "maintenance/review.mjs",
    "rehearsal/environment.cjs",
  ]) {
    const line = main
      .split(/\r?\n/)
      .find((line) => line.endsWith(`  dev/yansheng/governance/wave1/${name}`));
    checked(`../wave1/${name}`, line?.slice(0, 64));
  }
  const order = JSON.parse(checked("order.json", files["order.json"]));
  const stages = order.map((step) => checked(step.file, step.fileSha256));
  return {
    id: sha(
      JSON.stringify([
        frozen,
        files,
        ...["deploy.mjs", "migration.mjs", "controls.mjs", "bundle.mjs"].map((name) =>
          sha(readFileSync(new URL(name, import.meta.url))),
        ),
      ]),
    ),
    stages,
    digests: order.map((step) => step.payloadSha256),
    queue: checked("sql/00-queue.sql", files["sql/00-queue.sql"]),
    gate: checked("sql/gate.sql", files["sql/gate.sql"]),
    catalog: checked("sql/catalog.sql", files["sql/catalog.sql"]),
  };
}
