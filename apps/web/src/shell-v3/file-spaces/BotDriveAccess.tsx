import { Button, Input, OptionSelect } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { useWorkspaceRoster } from "../../pages/auth/WorkspaceOverview";
import { useWorkspace } from "../workspace-context";
import type { Drive, Member, RequestFiles, Space } from "./client";
import { client, failure } from "./client";
import { botLabels } from "./labels";

const roles = [
  { value: "revoke", label: "未授权" },
  { value: "access", label: "只读" },
  { value: "manage", label: "管理文件" },
];
function BotRow({
  bot,
  home,
  verified,
  save,
}: {
  home: string;
  verified: boolean;
  bot: Drive["bots"][number];
  save: (role: string, root: string) => void;
}) {
  const [role, setRole] = useState<string>(bot.role ?? "revoke");
  const [root, setRoot] = useState(bot.root ?? "");
  return (
    <div className="grid gap-2 border-t py-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 flex-1 truncate">{bot.name}</strong>
        <span className="rounded-md bg-muted px-2 py-1 text-label">{home}</span>
        <OptionSelect
          className="w-28 shrink-0"
          aria-label={bot.name + "　" + home + " 的访问权限"}
          disabled={!verified}
          options={roles}
          value={role}
          onValueChange={setRole}
        />
        <Button
          size="sm"
          aria-label={"保存 " + bot.name + "　" + home + " 的授权"}
          disabled={!verified}
          onClick={() => save(role, root.trim())}
        >
          保存
        </Button>
        {bot.role && (
          <Button
            size="sm"
            variant="outline"
            aria-label={"撤销 " + bot.name + "　" + home + " 的授权"}
            disabled={!verified}
            onClick={() => verified && save("revoke", "")}
          >
            撤销
          </Button>
        )}
      </div>
      {role !== "revoke" && (
        <Input
          disabled={!verified}
          value={root}
          onChange={(e) => setRoot(e.target.value)}
          aria-label="限定根目录"
          placeholder="可选，粘贴根文件夹 ID，留空允许整个云盘"
        />
      )}
    </div>
  );
}
export function BotDriveAccess({ botId }: { botId?: string }) {
  const [drive, set] = useState<Drive>();
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void client(controller.signal)<Drive>("status", {}, true)
      .then(set)
      .catch((e) => {
        if (!controller.signal.aborted) fail(failure(e));
      });
    return () => controller.abort();
  }, []);
  const roster = useWorkspaceRoster(useWorkspace().data.uid, "workspaces");
  const spaces = roster.error ? undefined : roster.spaces;
  // Only a unique directory mapping can authorize a change. Display labels and
  // duplicate-name suffixes are never evidence of ownership.
  const owners = new Map<string, number>();
  for (const space of spaces ?? []) {
    for (const bot of space.bots) owners.set(bot.id, (owners.get(bot.id) ?? 0) + 1);
  }
  const verified = (id: string) => owners.get(id) === 1;
  const save = async (bot: string, role: string, root: string) => {
    if (!verified(bot)) return;
    const request = client(new AbortController().signal);
    try {
      fail("");
      await request("delegate", { version: drive?.version, bot, role, root }, true);
      set(await request<Drive>("status", {}, true));
      refresh((r) => r + 1);
    } catch (e) {
      fail(failure(e));
    }
  };
  const labels = botLabels(
    drive?.bots.map(({ id, name }) => ({ id, name })) ?? [],
    spaces?.map((space) => ({ ...space, bots: space.bots.filter((bot) => verified(bot.id)) })),
  );
  const list = drive?.bots.filter((b) => !botId || botId === b.id);
  return (
    <div className="max-h-96 overflow-auto text-body-sm">
      <p className="pb-3 text-muted-foreground">只有你本人发起的私聊可以使用授权。</p>
      {error && <p role="alert">{error}</p>}
      {list?.some((b) => !verified(b.id)) && (
        <div>
          <p role="status">
            {!spaces && !roster.error
              ? "正在核实 Bot 归属…"
              : "部分 Bot 归属待核实，暂时无法保存或撤销其授权。"}
          </p>
          {(spaces || roster.error) && (
            <Button variant="outline" onClick={roster.retry}>
              重新核实 Bot 归属
            </Button>
          )}
        </div>
      )}
      {list?.length === 0 && <p>暂无可授权的 Bot</p>}
      {list?.map((b) => (
        <BotRow
          verified={verified(b.id)}
          home={labels.get(b.id) ?? "归属待核实"}
          key={b.id + revision}
          bot={b}
          save={(role, root) => void save(b.id, role, root)}
        />
      ))}
    </div>
  );
}
export function SpaceMembers({ space, request }: { space: Space; request: RequestFiles }) {
  const roster = useWorkspaceRoster(useWorkspace().data.uid, "workspaces");
  const [targets, set] = useState<Member[]>([]);
  const [error, fail] = useState("");
  const labels = botLabels(
    targets.filter((m) => m.kind === "bot"),
    roster.spaces,
  );
  const [q, search] = useState("");
  const [tick, refresh] = useState(0);
  useEffect(() => {
    void request<{ targets: Member[] }>("members", { space: space.id })
      .then((r) => set(r.targets))
      .catch((e) => fail(failure(e)));
  }, [request, space, tick]);
  const save = async (m: Member, role: string) => {
    try {
      fail("");
      await request("grant", { space: space.id, subject: m.id, type: m.kind, role });
      refresh((i) => i + 1);
    } catch (e) {
      fail(failure(e));
    }
  };
  return (
    <div className="space-y-3 text-body-sm">
      {space.kind === "private" && (
        <p>仅本人可用。可逐台授权私人 Bot，从新对话回合生效，撤销后立即停止访问。</p>
      )}
      <Input
        aria-label={space.kind === "private" ? "查找私人 Bot" : "查找同事、部门和 Bot"}
        placeholder={space.kind === "private" ? "查找私人 Bot" : "查找同事、部门和 Bot"}
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      <div className="max-h-96 overflow-auto">
        {roster.error && (
          <Button variant="outline" onClick={roster.retry}>
            重新核实 Bot 归属
          </Button>
        )}
        {targets
          .filter((m) => m.name.includes(q))
          .map((m) => (
            <div key={m.kind + m.id} className="flex items-center gap-2 border-b py-2">
              <span className="text-label text-muted-foreground">
                {{ user: "同事", bot: "Bot", department: "部门" }[m.kind]}
              </span>
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              {m.kind === "bot" && (
                <span className="max-w-[45%] break-words rounded-md bg-muted px-2 py-1 text-label">
                  {labels.get(m.id)}
                </span>
              )}
              {space.owner_access && m.kind === "user" && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void save(m, m.officer ? "dismiss" : "officer")}
                >
                  {m.officer ? "撤销负责人" : "设为负责人"}
                </Button>
              )}
              <OptionSelect
                className="w-28 shrink-0"
                aria-label={m.name + (m.kind === "bot" ? "　" + labels.get(m.id) : "") + " 权限"}
                disabled={m.kind === "bot" && labels.get(m.id)?.startsWith("归属待核实")}
                options={roles}
                value={m.role ?? "revoke"}
                onValueChange={(v) => void save(m, v)}
              />
            </div>
          ))}
      </div>
    </div>
  );
}
