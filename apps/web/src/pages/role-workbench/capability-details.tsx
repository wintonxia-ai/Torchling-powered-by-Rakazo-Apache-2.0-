import type { Bot } from "@rakazo/contracts";
import { EngineeringCapabilitiesSchema } from "@rakazo/contracts";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { BotAuthoredSkills } from "../../components/integrations/native-skill-training";
import { BotSkillLoads } from "../../components/integrations/skill-role-bindings";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { PluginsPanel } from "../plugins/PluginsOverlay";
import { useTeamDirectory } from "./ai-organizations";
import { BotSkillControlPanel } from "./BotSkillControlPanel";
import { usePosition } from "./private-roles";
import { WorkflowReference } from "./workflow-reference";

export function BotSkills({ bot }: { bot: Bot }) {
  const position = usePosition(bot);
  const queries = useSpaceQueries();
  const skills = useQuery(queries.skills.list.queryOptions({ input: { botId: bot.id } }));
  const trained = skills.data?.filter((skill) => skill.status === "saved");
  return (
    <div className="space-y-5">
      <BotSkillControlPanel key={bot.id} botId={bot.id} space={bot.spaceId} />
      {position.isError && <p role="alert">无法读取模板技能引用</p>}
      {position.data?.origin && (
        <div className="space-y-2">
          {(
            [
              ["模板必需技能", position.data.origin.requiredSkills],
              ["模板推荐技能", position.data.origin.recommendedSkills],
            ] as const
          ).map(([label, refs]) => (
            <div key={label}>
              <SectionHeading>{label}</SectionHeading>
              <p className="text-body-sm text-muted-foreground">
                {refs.map((r) => r.name).join("、") || "无"}
              </p>
            </div>
          ))}
        </div>
      )}
      <Button
        size="sm"
        variant="outline"
        render={
          <Link
            to={`/app/${encodeURIComponent(bot.id)}?skills&spaceId=${encodeURIComponent(bot.spaceId)}`}
          />
        }
      >
        打开技能中心
      </Button>
      {import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" &&
        position.data?.kind === "private" && <BotAuthoredSkills bot={bot.id} space={bot.spaceId} />}
      <section>
        <SectionHeading className="mb-2">已保存的教学技能</SectionHeading>
        {skills.isError ? (
          <p role="alert">
            暂时无法读取技能{" "}
            <Button size="xs" variant="ghost" onClick={() => void skills.refetch()}>
              重试
            </Button>
          </p>
        ) : !trained ? (
          <p className="text-muted-foreground">正在读取技能…</p>
        ) : trained.length ? (
          <ul className="list-disc ps-5">
            {trained.map((skill) => (
              <li key={skill.id}>{skill.name}</li>
            ))}
          </ul>
        ) : (
          <p className="text-body-sm text-muted-foreground">暂无已保存的训练技能</p>
        )}
      </section>
      {import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && (
        <dl>
          <BotSkillLoads bot={bot.id} space={bot.spaceId} />
        </dl>
      )}
    </div>
  );
}

export function BotWorkflows({ bot }: { bot: Bot }) {
  const position = usePosition(bot);
  const steps = position.data?.origin?.defaults?.workflow;
  return (
    <div className="space-y-4">
      {position.isError && <p role="alert">无法读取模板工作步骤</p>}
      {steps?.length ? (
        <section>
          <SectionHeading>模板工作步骤</SectionHeading>
          <ol className="list-decimal ps-5">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </section>
      ) : null}
      <WorkflowReference key={bot.id} bot={bot} />
    </div>
  );
}

export function TeamApps({ bot }: { bot: Bot }) {
  const uid = useQueryUserId();
  const roster = useTeamDirectory(uid ?? "", bot.spaceId, !!uid);
  const apps = roster.data?.items
    .find((t) => t.space === bot.spaceId)
    ?.members.find((row) => row.id === bot.id)?.applications;
  return (
    <>
      <section>
        <SectionHeading>单独授权给此 Bot 的应用</SectionHeading>
        {roster.isPending ? (
          <p>正在读取…</p>
        ) : roster.isError || !apps ? (
          <p role="alert">无法核实应用权限</p>
        ) : (
          <p>{apps.join("、") || "暂无单独授权的应用"}</p>
        )}
      </section>
      <EngineeringGrants bot={bot} />
    </>
  );
}
export function BotApps({ bot }: { bot: Bot }) {
  return <PersonalApps key={JSON.stringify([bot.spaceId, bot.id])} bot={bot} />;
}
function PersonalApps({ bot }: { bot: Bot }) {
  const [editing, toggle] = useState(false);
  const [catalog, showCatalog] = useState(false);
  const queries = useSpaceQueries();
  const assignments = useQuery(
    queries.mcp.assignments.list.queryOptions({ input: { botId: bot.id } }),
  );
  const servers = useQuery(queries.mcp.servers.list.queryOptions());
  const save = useSave({
    save: async ({ serverId, grant }: { serverId: string; grant: boolean }, rpc) => {
      const existing = await rpc.mcp.assignments.list({ botId: bot.id });
      if (existing.some((row) => row.serverId === serverId) === grant) return existing;
      const next = existing
        .filter((row) => row.serverId !== serverId)
        .map(({ serverId, allowAllTools, allowedTools }) => ({
          serverId,
          allowAllTools,
          allowedTools,
        }));
      if (grant) next.push({ serverId, allowAllTools: true, allowedTools: [] });
      return rpc.mcp.assignments.replace({ botId: bot.id, assignments: next });
    },
    stale: [queries.mcp.assignments.key()],
    failed: "无法保存应用授权",
  });
  const assigned = new Map(assignments.data?.map((a) => [a.serverId, a]));
  const apps = servers.data?.filter((s) => editing || s.allBots || assigned.has(s.id));
  return (
    <div className="space-y-4">
      <section>
        <div className="flex flex-wrap items-center gap-2">
          <SectionHeading className="me-auto">{bot.name} 的应用权限</SectionHeading>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={editing}
            onClick={() => toggle(!editing)}
          >
            {editing ? "完成管理" : "管理应用连接"}
          </Button>
        </div>
        {servers.isError || assignments.isError ? (
          <p role="alert">无法核对应用授权</p>
        ) : !assignments.data || !apps ? (
          <p>正在读取…</p>
        ) : !apps.length ? (
          <p>暂无已分配的应用</p>
        ) : (
          <ul className="divide-y divide-border">
            {apps.map((s) => {
              const a = assigned.get(s.id);
              return (
                <li key={s.id} className="py-2">
                  <strong>{s.name}</strong>
                  <p className="text-body-sm text-muted-foreground">
                    {!s.enabled
                      ? "已停用"
                      : s.allBots
                        ? "分配给全部 Bot"
                        : a
                          ? "分配给此 Bot"
                          : "未授权"}
                    {a && !a.allowAllTools && (
                      <span className="ms-2 text-muted-foreground">
                        {a.allowedTools.join("、") || "无已授权工具"}
                      </span>
                    )}
                  </p>
                  {editing && !s.allBots && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2"
                      disabled={save.pending || assignments.isFetching || (!s.enabled && !a)}
                      onClick={() => save.run({ serverId: s.id, grant: !a })}
                    >
                      {a ? "撤销授权" : "授权全部工具"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {editing && (
          <>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              aria-expanded={catalog}
              onClick={() => showCatalog(!catalog)}
            >
              {catalog ? "收起应用目录" : "浏览应用目录"}
            </Button>
            {catalog && (
              <div className="mt-3 flex min-h-96 flex-col">
                <PluginsPanel activeBotId={bot.id} />
              </div>
            )}
          </>
        )}
      </section>
      <EngineeringGrants bot={bot} />
    </div>
  );
}

function EngineeringGrants({ bot }: { bot: Bot }) {
  const user = useQueryUserId();
  const grants = useQuery({
    queryKey: ["torchling", "engineering-capabilities", user, bot.spaceId, bot.id],
    enabled: Boolean(user),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
    queryFn: async ({ signal }) => {
      const r = await fetch(
        `/api/v1/torchling/engineering-capabilities?bot=${encodeURIComponent(bot.id)}`,
        {
          headers: { "x-rakazo-space-id": bot.spaceId },
          credentials: "same-origin",
          cache: "no-store",
          signal,
        },
      );
      if (!r.ok) throw Error("YSEES 授权查询暂不可用");
      const body = await r.json();
      if (body?.status === "unconfigured") return null;
      const data = EngineeringCapabilitiesSchema.parse(body.capabilities);
      if (body.status !== "connected" || data.bot_id !== bot.id) throw Error("无法核对 Bot 身份");
      return data;
    },
  });
  const data = grants.data;
  return (
    <section>
      <div className="flex items-center justify-between">
        <SectionHeading>YSEES 工程授权</SectionHeading>
        <Button
          variant="ghost"
          size="xs"
          disabled={grants.isFetching}
          onClick={() => void grants.refetch()}
        >
          刷新
        </Button>
      </div>
      {grants.isError ? (
        <p role="alert">无法核对 YSEES 当前授权</p>
      ) : grants.isFetching || data === undefined ? (
        <p>正在核对授权…</p>
      ) : data === null ? (
        <p>尚未连接授权查询服务</p>
      ) : data.mapping === "disabled" ? (
        <p>Bot 身份已停用</p>
      ) : data.mapping === "unmapped" ? (
        <p>尚未映射到 YSEES 身份</p>
      ) : !data.grants.length ? (
        <p>尚无工程授权</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.grants.map((g) => (
            <li key={g.id} className="py-2">
              <p className="font-medium">
                {g.project}
                <span className="mx-2 text-muted-foreground">{g.harness}</span>
                {{ active: "有效", suspended: "已暂停", revoked: "已撤销" }[g.state]}
              </p>
              <p>
                {g.repository}
                <span className="ms-2 text-muted-foreground">{g.branch}</span>
              </p>
              <p className="text-body-sm text-muted-foreground">
                <span>操作 {g.operations.join("、") || "无"}</span>
                <span className="ms-2 text-muted-foreground">
                  工具 {g.tools.join("、") || "无"}
                </span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
