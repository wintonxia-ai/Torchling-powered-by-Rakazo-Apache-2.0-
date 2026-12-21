import type { AgentRunRequest, ConnectorTool } from "@rakazo/adapter-kit";
import type { Scope as TenantScope } from "@rakazo/contracts/stage-a";
import type { EvolutionKind, ProposalContext } from "@rakazo/db/stage-a";
import {
  accessDenied,
  adminRequired,
  disabled,
  evolutionPersonalHome,
  evolutionRollout,
  evolutionTeam,
  inspectEvolution,
  inspectPersonalGovernance,
  personalInspectInput,
  submitEvolution,
} from "@rakazo/db/stage-a";
import type { Deps, Scope } from "../../models/torchling-router/turn-routing.js";
import type { Runtime } from "../composition/tenant.js";
import { transaction } from "../composition/tenant.js";
import {
  evolutionDefinition,
  evolutionFailure,
  inspectInput,
  inspectName,
  isEvolution,
  personalInspectName,
  allProposalNames as proposalNames,
} from "./tool-definitions.js";

export function directEvolution(scope: Scope, channel: string) {
  return (
    channel === "native" &&
    scope.trigger === "user" &&
    scope.allowHandoff &&
    !scope.order &&
    !scope.peerMessage &&
    !scope.supervision &&
    !scope.publicConversation &&
    !scope.skillCase
  );
}
export function evolutionGate(r: Runtime, s: TenantScope, runId: string) {
  const trusted = new WeakMap<ConnectorTool, () => Promise<boolean>>();
  const permitted = (t: ConnectorTool) =>
    trusted.has(t) && process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS === "1";
  return {
    permitted,
    async fresh(tool: ConnectorTool) {
      return permitted(tool) && (await trusted.get(tool)!());
    },
    async equip(deps: Deps, scope: Scope, request: AgentRunRequest) {
      const lease = deps.runLease;
      if (
        !directEvolution(scope, s.channel) ||
        !lease ||
        runId !== lease.runId ||
        runId !== request.runId ||
        s.threadId !== request.threadId ||
        s.botId !== request.botId ||
        deps.runtime.describe().id !== "pi" ||
        process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS !== "1"
      )
        return request;
      const run = {
        id: runId,
        owner: lease.owner,
        fence: String(lease.fence),
        taskId: scope.taskId,
      };
      const checked = <T>(fn: (c: ProposalContext, kinds: EvolutionKind[]) => Promise<T>) =>
        transaction(r.pool, s, async (db) => {
          r.signal.throwIfAborted();
          if (
            !directEvolution(scope, s.channel) ||
            deps.runLease?.runId !== runId ||
            deps.runLease.owner !== run.owner ||
            String(deps.runLease.fence) !== run.fence
          )
            throw accessDenied();
          const home = await db.query(
            "SELECT FROM torchling_governance.personal_workspaces WHERE org=$1 AND space=$2 AND uid=$3 AND main_bot=$4",
            [s.orgId, s.spaceId, s.userId, s.botId],
          );
          const team = home.rows.length
            ? await evolutionPersonalHome(db, s, { run })
            : await evolutionTeam(db, s, { run });
          const allowed = await evolutionRollout(db, s, team.personal ? null : team.id, r.policies);
          return fn(
            { db, s, team, policies: r.policies },
            allowed.filter((k) => k !== "enterprise_standard" || team.admin === true),
          );
        });
      let kinds: EvolutionKind[],
        personal = false;
      try {
        kinds = await checked(async (c, k) => {
          personal = !!c.team.personal;
          return k;
        });
      } catch {
        return request;
      }
      if (!kinds.length) return request;
      const definitions = [
        evolutionDefinition(undefined, personal),
        ...kinds.map((k) => evolutionDefinition(k, personal)),
      ];
      const granted = (allowed: EvolutionKind[], name: string) =>
        allowed.length > 0 &&
        (name === (personal ? personalInspectName : inspectName) ||
          allowed.some((k) => proposalNames[k] === name));
      for (const t of definitions)
        trusted.set(t, () => checked(async (_, k) => granted(k, t.name)));
      const result: AgentRunRequest = {
        ...request,
        tools: [...request.tools.filter((t) => !isEvolution(t.name)), ...definitions],
        async executeTool(name, args, id, route, observer) {
          if (!isEvolution(name)) return request.executeTool?.(name, args, id, route, observer);
          try {
            if (
              personal &&
              name === proposalNames.enterprise_standard &&
              !kinds.includes("enterprise_standard")
            )
              throw adminRequired();
            if (route || !granted(kinds, name)) throw accessDenied();
            return await checked(async (c, allowed) => {
              if (!!c.team.personal !== personal) throw accessDenied();
              if (name === proposalNames.enterprise_standard && !c.team.admin)
                throw adminRequired();
              if (!granted(allowed, name)) throw disabled();
              if (name === personalInspectName)
                return {
                  ok: true,
                  ...(await inspectPersonalGovernance(
                    c,
                    personalInspectInput.parse(args).targetOrgId,
                  )),
                };
              if (name === inspectName) {
                inspectInput.parse(args);
                return { ok: true, ...(await inspectEvolution(c)) };
              }
              const kind = kinds.find((k) => proposalNames[k] === name);
              if (!kind) throw accessDenied();
              return { ok: true, ...(await submitEvolution(c, kind, args, runId, name, id)) };
            });
          } catch (e) {
            return evolutionFailure(e);
          }
        },
      };
      return result;
    },
  };
}
export type EvolutionGate = ReturnType<typeof evolutionGate>;
export function evolutionProposalTools(
  deps: Deps,
  org: string,
  scope: Scope,
  gate?: EvolutionGate,
) {
  return async (request: AgentRunRequest) =>
    org && gate ? gate.equip(deps, scope, request) : request;
}
