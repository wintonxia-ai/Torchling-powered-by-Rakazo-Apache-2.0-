import { createHash } from "node:crypto";
import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { PositionPin } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import { sealDebugPayload } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { inspectPosition } from "../../stage-a/schedule/inference-trace.js";
import { redactWirePayload } from "./redact-wire-payload.js";

type Scope = { spaceId: string; botId: string; userId: string; taskId: string };
export type EvidenceSource = { kind: string; id: string; text: string };
type Match = { pointer: string; start: number; end: number };
// A tool result may itself be serialized JSON in a provider message.
// Match the exact escaped body and keep offsets in the provider string.
function skillWireText(text: string) {
  return JSON.stringify(text).slice(1, -1);
}
/** JSON Pointer plus UTF-16 offsets into the provider string. No source text is stored. */
function locate(value: unknown, text: string, pointer: string, matches: Match[], depth = 0) {
  if (matches.length >= 32 || depth > 40) return;
  if (typeof value === "string") {
    let from = 0;
    while (matches.length < 32) {
      const start = value.indexOf(text, from);
      if (start < 0) break;
      from = start + text.length;
      matches.push({ pointer, start, end: from });
    }
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      locate(
        child,
        text,
        `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
        matches,
        depth + 1,
      );
      if (matches.length >= 32) break;
    }
  }
}
export async function withDispatchEvidence(
  db: PrismaClient,
  org: string,
  scope: Scope,
  request: AgentRunRequest,
  sources: EvidenceSource[],
): Promise<AgentRunRequest> {
  const eligible = await bestEffort(
    "torchling.debug_scope",
    db.$queryRaw<
      { capture: string | null; workflow: boolean }[]
    >`SELECT torchling_governance.debug_capture_id(g.org,g.uid,h.space,${request.runId},${request.threadId},${request.sourceMessageId ?? null}) AS capture, w.workflow
      FROM torchling_governance.active_bot_debuggers g
      JOIN torchling_governance.bot_debug_grants d USING(org,uid)
      JOIN torchling_governance.private_skill_workspaces h USING(org,uid)
      JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid
      CROSS JOIN LATERAL (SELECT EXISTS(
        SELECT 1 FROM torchling_governance.workflow_instances i
              JOIN torchling_governance.workflow_releases rel USING(org,owner_id,draft_id,revision)
        JOIN torchling_governance.workflow_node_runs nr ON nr.instance=i.id
        WHERE i.org=g.org AND i.owner_id=h.uid AND i.space_id=h.space
          AND i.state='running' AND nr.state='running' AND nr.lease::text=${request.runId}
          AND i.id::text||'/'||nr.node::text=${scope.taskId} AND ${request.threadId}::text=${scope.taskId}::text
          AND EXISTS(SELECT 1 FROM jsonb_array_elements(rel.definition->'nodes') n
              WHERE n->>'id'=nr.node::text AND n->>'kind'='BOT_TASK' AND n->>'botId'=b.id)
      ) AS workflow) w
      WHERE g.org=${org} AND g.uid=${scope.userId} AND h.space=${scope.spaceId}
        AND b.id=${scope.botId} AND b."archivedAt" IS NULL
        AND (w.workflow OR EXISTS(SELECT 1 FROM public.threads t WHERE t.id=${request.threadId}
          AND t."botId"=b.id AND t."userId"=h.uid AND t."spaceId"=h.space AND t."groupId" IS NULL AND t."externalConversationId" IS NULL))`,
  );
  if (!eligible?.length) return request;
  return {
    ...request,
    captureVisibleOutput: Boolean(eligible[0]?.capture),
    onProviderDispatch: async (e) => {
      let bytes: number | null = null,
        digest: string | null = null;
      let sealed: string | null = null;
      let state = e.phase === "dispatch" ? "no_body" : "metadata";
      const sections: { field: string; bytes: number; digest: string }[] = [];
      const fragments =
        eligible[0]?.capture && e.run === request.runId && e.phase === "dispatch"
          ? sources
              .filter((s) => s.text.length > 0)
              .slice(0, 64)
              .map((s) => ({
                kind: s.kind,
                id: s.id,
                digest: createHash("sha256").update(s.text).digest("hex"),
                bytes: Buffer.byteLength(s.text),
                fields: [] as string[],
                locations: [] as Match[],
              }))
          : [];
      const observed = sources.filter((s) => s.text.length > 0).slice(0, 64);
      const escapedSkills = fragments.map((f, i) =>
        f.kind === "岗位私有技能" ? skillWireText(observed[i]!.text) : undefined,
      );
      if (e.phase === "sdk_result" && eligible[0]?.capture && e.visibleOutput !== undefined) {
        const reply = {
          role: "assistant",
          content: e.visibleOutput,
          truncated: e.outputTruncated ?? false,
        };
        sealed =
          (await bestEffort(
            "torchling.debug_seal_output",
            sealDebugPayload(
              db,
              { org, uid: scope.userId, space: scope.spaceId, attempt: e.id },
              JSON.stringify(redactWirePayload(reply, new Set([reply.content]))),
            ),
          )) ?? null;
        state = sealed ? "captured" : "key_unavailable";
      }
      if (typeof e.body === "string") {
        bytes = Buffer.byteLength(e.body);
        digest = createHash("sha256").update(e.body).digest("hex");
        state = "oversize";
        if (!eligible[0]?.capture) state = "capture_off";
        else if (bytes <= 2_000_000) {
          let json: Record<string, unknown> | null = null;
          try {
            json = JSON.parse(e.body);
          } catch {
            /* Non-JSON payloads still have a body digest. */
          }
          state = "invalid_json";
          if (json && typeof json === "object") {
            state = "capture_off";
            if (eligible[0]?.capture) {
              const visible = new Set(
                observed
                  .filter(
                    (s) =>
                      s.kind === "本次任职" ||
                      (!eligible[0]?.workflow && (s.kind === "用户输入" || s.kind === "对话历史")),
                  )
                  .map((s) => s.text),
              );
              sealed =
                (await bestEffort(
                  "torchling.debug_seal",
                  sealDebugPayload(
                    db,
                    { org, uid: scope.userId, space: scope.spaceId, attempt: e.id },
                    JSON.stringify(
                      redactWirePayload(
                        json,
                        visible,
                        observed.filter((s) => s.kind === "本次任职").map((s) => s.text),
                      ),
                    ),
                  ),
                )) ?? null;
              state = sealed ? "captured" : "key_unavailable";
            }
          }
          for (const name of ["system", "instructions", "messages", "input", "tools", "contents"]) {
            if (!json || !Object.hasOwn(json, name)) continue;
            const value = json[name];
            const list = Array.isArray(value) ? value : [value];
            // Preserve system instructions and the newest turn, using original wire offsets.
            const tail = name === "messages" || name === "contents" || name === "input";
            for (let i = 0; i < Math.min(list.length, 256); i++) {
              const j = tail && list.length > 256 && i >= 32 ? list.length - 256 + i : i;
              const part = list[j];
              const data = JSON.stringify(part);
              const field = Array.isArray(value) ? `${name}[${j}]` : name;
              for (const [index, f] of fragments.entries()) {
                const before = f.locations.length;
                locate(
                  part,
                  observed[index]!.text,
                  `/${name}${Array.isArray(value) ? `/${j}` : ""}`,
                  f.locations,
                );
                const escaped = escapedSkills[index];
                if (escaped && escaped !== observed[index]!.text && f.locations.length === before) {
                  locate(
                    part,
                    escaped,
                    `/${name}${Array.isArray(value) ? `/${j}` : ""}`,
                    f.locations,
                  );
                }
                if (f.locations.length > before) f.fields.push(field);
              }
              sections.push({
                field: Array.isArray(value) ? `${name}[${j}]` : name,
                bytes: Buffer.byteLength(data),
                digest: createHash("sha256").update(data).digest("hex"),
              });
            }
          }
        }
      }
      await bestEffort(
        "workflow.provider_dispatch_evidence",
        db.$executeRaw`INSERT INTO torchling_governance.provider_dispatch_events
      (org,uid,space,bot,task,run,attempt,phase,provider,model,status,bytes,digest,fields,provenance,parent_run,conversation,message_ref,payload_state,payload_sealed,payload_expires,wire_info)
      SELECT ${org},${scope.userId},${scope.spaceId},${scope.botId},${scope.taskId},${e.run},${e.id}::uuid,${e.phase},${e.provider},${e.model},${e.status ?? null}::int,${bytes}::int,${digest},${JSON.stringify(sections)}::jsonb,${JSON.stringify(fragments)}::jsonb,${request.runId},${request.threadId},${request.sourceMessageId ?? null},
      CASE WHEN ${state}='captured' AND NOT coalesce(d.can_view_payload AND d.capture_until>now() AND d.capture_id=${eligible[0]?.capture ?? null}::uuid,false) THEN 'capture_off' ELSE ${state} END,
      CASE WHEN d.can_view_payload AND d.capture_until>now() AND d.capture_id=${eligible[0]?.capture ?? null}::uuid THEN ${sealed}::text END,
      CASE WHEN d.can_view_payload AND d.capture_until>now() AND d.capture_id=${eligible[0]?.capture ?? null}::uuid AND ${sealed !== null} THEN now()+interval '24 hours' END
      ,${JSON.stringify({ previousAttempt: e.previousAttempt, endpoint: e.endpoint, finishReason: e.finishReason, usage: e.usage, toolNames: e.toolNames })}::jsonb
      FROM torchling_governance.active_bot_debuggers g JOIN torchling_governance.bot_debug_grants d USING(org,uid) JOIN torchling_governance.private_skill_workspaces h ON h.org=g.org AND h.uid=g.uid JOIN public.bots b ON b."spaceId"=h.space AND b."userId"=h.uid WHERE g.org=${org} AND g.uid=${scope.userId} AND h.space=${scope.spaceId} AND b.id=${scope.botId} AND b."archivedAt" IS NULL ON CONFLICT DO NOTHING`,
      );
    },
  };
}

/** Independent of optional legacy capture. Only the per-attempt six-field projection leaves this adapter. */
export function withPositionEvidence(
  request: AgentRunRequest,
  pin: PositionPin,
  record: (attempt: string, proof: ReturnType<typeof inspectPosition> | null) => Promise<void>,
): AgentRunRequest {
  return {
    ...request,
    onProviderDispatch: async (event) => {
      if (event.phase === "dispatch" && event.run === request.runId) {
        let proof: ReturnType<typeof inspectPosition> | null = null;
        if (typeof event.body === "string") {
          try {
            proof = inspectPosition(event.body, pin);
          } catch {
            /* Opaque provider encoding. */
          }
        }
        await record(event.id, proof);
      }
      await request.onProviderDispatch?.({ ...event, body: undefined, visibleOutput: undefined });
    },
  };
}
