import { createHash } from "node:crypto";
import { RefSchema } from "@rakazo/contracts/stage-a";
export function digest(value: unknown) {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");
}
export function reference(id: string, rev: string, value: unknown) {
  return RefSchema.parse({ id, rev, digest: digest(value) });
}
