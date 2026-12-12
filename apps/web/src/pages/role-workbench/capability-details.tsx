import { EngineeringCapabilitiesSchema } from "@rakazo/contracts";
import type { Bot } from "@rakazo/contracts";
import { Link } from "react-router-dom";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { BotAuthoredSkills } from "../../components/integrations/native-skill-training";
import { BotSkillLoads } from "../../components/integrations/skill-role-bindings";
import { useQueryUserId, useSpaceQueries } from "../../lib/query/query";
import { usePosition } from "./private-roles";

export function BotSkills({ bot }: { bot: Bot }) {
  const position = usePosition(bot);
  const queries = useSpaceQueries();
  const skills = useQuery(queries.skills.list.queryOptions({ input: { botId: bot.id } }));
  const trained = skills.data?.filter((skill) => skill.status === "saved");
  return (
    <div className="space-y-5">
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
              <h3 className="font-medium">{label}</h3>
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
        render={<Link to={"/app/" + encodeURIComponent(bot.id) + "?skills"} />}
      >
        打开技能中心
      </Button>
      {import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE==="1" && position.data?.kind==="private" && <BotAuthoredSkills bot={bot.id} space={bot.spaceId} />}
      <section>
        <h3 className="mb-2 font-medium">已保存的教学技能</h3>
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
  const queries = useSpaceQueries();
  const routines = useQuery(queries.routines.list.queryOptions({ input: { botId: bot.id } }));
  const routineUrl = (id: string) =>
    "/app/" +
    encodeURIComponent(bot.id) +
    "?" +
    new URLSearchParams({ routine: id, routineBot: bot.id }).toString();
  const steps = position.data?.origin?.defaults?.workflow;
  return (
    <div className="space-y-4">
      {position.isError && <p role="alert">无法读取模板工作步骤</p>}
      {steps?.length ? (
        <section>
          <h3 className="font-medium">模板工作步骤</h3>
          <ol className="list-decimal ps-5">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </section>
      ) : null}
      <section>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium">已配置的例行任务</h3>
          <Button variant="outline" size="sm" render={<Link to={routineUrl("new")} />}>
            新建例行任务
          </Button>
        </div>
        {routines.isError ? (
          <p role="alert">暂时无法读取例行任务</p>
        ) : !routines.data ? (
          <p>正在读取…</p>
        ) : routines.data.length ? (
          <ul className="divide-y divide-border">
            {routines.data.map((r) => (
              <li key={r.id} className="flex justify-between gap-3 py-2">
                <Link to={routineUrl(r.id)} className="hover:underline">
                  {r.name}
                </Link>
                <span>{r.active ? "已启用" : "已暂停"}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p>暂无例行任务</p>
        )}
      </section>
    </div>
  );
}

export function BotApps({ bot }: { bot: Bot }) {
  const queries = useSpaceQueries();
  const assignments = useQuery(
    queries.mcp.assignments.list.queryOptions({ input: { botId: bot.id } }),
  );
  const servers = useQuery(queries.mcp.servers.list.queryOptions());
  const assigned = new Map(assignments.data?.map((a) => [a.serverId, a]));
  const apps = servers.data?.filter((s) => s.allBots || assigned.has(s.id));
  return (
    <div className="space-y-4">
      <section>
        <h3 className="font-medium">当前账号的 MCP 应用</h3>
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
                    {!s.enabled ? "已停用" : s.allBots ? "分配给全部 Bot" : "分配给此 Bot"}
                    {a && !a.allowAllTools && " · " + (a.allowedTools.join("、") || "无已授权工具")}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          render={<Link to={"/app/" + encodeURIComponent(bot.id) + "?integrations"} />}
        >
          管理应用连接
        </Button>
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
        "/api/v1/torchling/engineering-capabilities?bot=" + encodeURIComponent(bot.id),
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
        <h3 className="font-medium">YSEES 工程授权</h3>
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
                {g.project} · {g.harness} ·{" "}
                {{ active: "有效", suspended: "已暂停", revoked: "已撤销" }[g.state]}
              </p>
              <p>
                {g.repository} · {g.branch}
              </p>
              <p className="text-body-sm text-muted-foreground">
                操作 · {g.operations.join("、") || "无"}　工具 · {g.tools.join("、") || "无"}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
