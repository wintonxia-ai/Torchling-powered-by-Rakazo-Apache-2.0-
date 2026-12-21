import type { StageATx } from "@rakazo/contracts/stage-a";
import { createFailClosedStageAPorts } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import type { Session } from "../../torchling-customer/http.js";
import { accessRoutes } from "./access.js";

for (const role of ["owner", "admin"])
  for (const kind of ["default", "custom"] as const)
    for (const action of ["read", "write"]) {
      it(`denies ${role} cross-person ${kind} ${action} before content access`, async () => {
        const record = { content: "original", revision: 7 };
        const scope = {
          orgId: "org",
          userId: role,
          botId: "b",
          spaceId: "team",
          threadId: "t",
          channel: "native" as const,
        };
        const trace = {
          runId: "r",
          messageId: "m",
          turnId: "turn",
          inferenceId: "i",
          requestId: "request",
          stepId: "s",
        };
        const target = { id: "team", rev: "7", digest: "a".repeat(64) };
        const ports = createFailClosedStageAPorts();
        const resolve = vi.fn(ports.resolveExecutionContext);
        const commit = vi.fn(async () => {
          record.revision++;
          record.content = "new";
          return { id: "new" };
        });
        const origin = "https://access.test";
        const api = accessRoutes(
          origin,
          async () =>
            ({
              sessionId: "synthetic",
              actor: { userId: role, spaceId: "team", role },
            }) as unknown as Session,
          {
            ports: { ...ports, resolveExecutionContext: resolve },
            transaction: async (_s, c, run) =>
              run({
                scope,
                trace,
                organization: { owner: "colleague", kind },
                tx: {} as StageATx,
                effect: {
                  action,
                  target,
                  operationId: c.operationId,
                  count: 1,
                  bytes: 0,
                  reversible: true,
                  contentDigest: target.digest,
                },
                commit,
              }),
          },
        );
        const r = await api.request("/api/v1/torchling/stage-a/access", {
          method: "POST",
          headers: { cookie: "test=1", origin, "content-type": "application/json" },
          body: JSON.stringify({
            v: 1,
            operationId: "op",
            target,
            input: [{ source: "conversation", trust: "untrusted", body: action }],
          }),
        });
        expect(r.status).toBe(403);
        expect(resolve).not.toHaveBeenCalled();
        expect(commit).not.toHaveBeenCalled();
        expect(record).toEqual({ content: "original", revision: 7 });
      });
    }
