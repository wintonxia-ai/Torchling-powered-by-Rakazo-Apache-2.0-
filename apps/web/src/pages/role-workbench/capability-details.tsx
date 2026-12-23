import type { Bot } from "@rakazo/contracts";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import { useTeamDirectory } from "./ai-organizations";
import { BotSkillControlPanel } from "./BotSkillControlPanel";
import { usePosition } from "./private-roles";
import { WorkflowReference } from "./workflow-reference";

export function BotSkills({ bot }: { bot: Bot }) {
  return <BotSkillControlPanel key={bot.id} botId={bot.id} space={bot.spaceId} />;
}
export function BotWorkflows({ bot, teamId }: { bot: Bot; teamId?: string | null }) {
  return teamId ? (
    <WorkflowReference teamId={teamId} botId={bot.id} />
  ) : (
    <ReferenceSteps bot={bot} />
  );
}
function ReferenceSteps({ bot }: { bot: Bot }) {
  const position = usePosition(bot);
  const origin = position.data?.origin;
  const steps = origin?.defaults?.workflow;
  if (position.isError) return <p role="alert">无法读取岗位参考步骤</p>;
  if (!position.data) return <p role="status">正在读取岗位步骤…</p>;
  if (!steps?.length) return <p>未绑定多岗协作流程</p>;
  return (
    <section className="space-y-3">
      <SectionHeading>岗位标准作业步骤 · 参考 v{origin?.revision}</SectionHeading>
      <ol className="list-decimal space-y-2 ps-5">
        {steps.map((step, index) => (
          <li key={index}>{step}</li>
        ))}
      </ol>
    </section>
  );
}

export function TeamApps({ bot }: { bot: Bot }) {
  const uid = useQueryUserId();
  const roster = useTeamDirectory(uid ?? "", bot.spaceId, !!uid);
  const apps = roster.data?.items
    .find((t) => t.space === bot.spaceId)
    ?.members.find((row) => row.id === bot.id)?.applications;
  return (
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
  );
}
export function BotApps({ bot }: { bot: Bot }) {
  return <PersonalApps key={JSON.stringify([bot.spaceId, bot.id])} bot={bot} />;
}
function PersonalApps({ bot }: { bot: Bot }) {
  const [editing, toggle] = useState(false);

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
      </section>
    </div>
  );
}
