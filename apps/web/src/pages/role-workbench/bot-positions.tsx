import type { Bot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useQueryUserId } from "../../lib/query/query";
import { usePosition } from "./private-roles";

type BotRef = Pick<Bot, "id" | "spaceId">;
const appointment = z.object({
  botId: z.string(),
  position: z.object({ name: z.string().min(1), revision: z.number() }).nullable(),
});

async function publicPosition(bot: BotRef, signal: AbortSignal) {
  const url = new URL("/api/v1/torchling/governance/appointments", window.location.origin);
  url.searchParams.set("botId", bot.id);
  const response = await fetch(url, {
    headers: { "x-rakazo-space-id": bot.spaceId },
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (response.status === 403) throw new Error("当前账号无法查看公共任职");
  if (response.status === 401) throw new Error("请重新登录后查看任职");
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
    throw new Error("暂时无法读取公共任职");
  const result = appointment.safeParse(await response.json());
  if (!result.success || result.data.botId !== bot.id)
    throw new Error("无法核对这个 Bot 的任职记录");
  return result.data.position;
}

/** Both surfaces read the same account-, space- and bot-scoped facts. */
export function BotPositions({
  bot,
  compact = false,
  kind,
}: {
  bot: BotRef;
  compact?: boolean;
  kind?: "private" | "project" | "team" | "public";
}) {
  const uid = useQueryUserId();
  const settings = usePosition(bot);
  const seat = useQuery({
    queryKey: ["torchling", "bot-position", uid, bot.spaceId, bot.id],
    queryFn: ({ signal }) => publicPosition(bot, signal),
    enabled: !!uid && settings.data?.kind === "shared" && settings.isSuccess,
    retry: false,
  });
  const title = { team: "组织任职", project: "项目任职", public: "公共任职", private: "私人任职" }[
    kind ?? (settings.data?.kind === "shared" ? "public" : "private")
  ];
  const rows: { name: string; detail: string }[] = [];
  if (settings.isSuccess && settings.data.kind === "private")
    for (const role of settings.data.options.filter((o) => settings.data.roles.includes(o.id)))
      rows.push({ name: role.name, detail: title });
  if (settings.isSuccess && settings.data.kind === "shared" && seat.isSuccess && seat.data)
    rows.push({ name: seat.data.name, detail: `${title}第 ${seat.data.revision} 版` });
  const issue =
    settings.error?.message ?? (settings.data?.kind === "shared" ? seat.error?.message : undefined);
  const pending = settings.isPending || (settings.data?.kind === "shared" && seat.isPending);
  if (compact)
    return (
      <span
        className="block text-body-sm text-muted-foreground"
        data-testid="profile-current-positions"
      >
        {rows.length
          ? [...new Set(rows.map((r) => r.name))].join("、")
          : (issue ?? (pending ? "正在读取任职…" : "暂无生效岗位"))}
      </span>
    );
  return (
    <div className="space-y-3" data-testid="workbench-current-positions" aria-live="polite">
      {rows.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {rows.map((row) => (
            <li key={row.name + row.detail} className="px-4 py-3">
              <p className="font-medium">{row.name}</p>
              <p className="mt-0.5 text-body-sm text-muted-foreground">{row.detail}</p>
            </li>
          ))}
        </ul>
      )}
      {issue ? (
        <div
          className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground"
          role="status"
        >
          {issue}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              if (settings.isError) void settings.refetch();
              if (seat.isError) void seat.refetch();
            }}
          >
            重试
          </Button>
        </div>
      ) : (
        !rows.length && (
          <p className="text-body-sm text-muted-foreground">
            {pending ? "正在读取任职…" : "暂无生效岗位"}
          </p>
        )
      )}
    </div>
  );
}
