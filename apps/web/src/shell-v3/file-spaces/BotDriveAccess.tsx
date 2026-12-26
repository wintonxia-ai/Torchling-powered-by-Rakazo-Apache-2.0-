import { Button, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { useWorkspaceRoster } from "../../pages/auth/WorkspaceOverview";
import { useWorkspace } from "../workspace-context";
import type { Directory, Member, RequestFiles, Space } from "./client";
import { client, failure } from "./client";
import { botLabels } from "./labels";

const roles = [
  { value: "revoke", label: "未授权" },
  { value: "access", label: "只读" },
  { value: "manage", label: "管理文件" },
];
export function SpaceMembers({
  space,
  request,
  focusBotId,
  focusBotName,
}: {
  space: Space;
  request: RequestFiles;
  focusBotId?: string;
  focusBotName?: string;
}) {
  const roster = useWorkspaceRoster(useWorkspace().data.uid, "workspaces");
  const [targets, set] = useState<Member[]>([]);
  const [error, fail] = useState("");
  const labels = botLabels(
    targets.filter((m) => m.kind === "bot"),
    roster.spaces,
  );
  const params = new URLSearchParams(window.location.search);
  const grantBot = focusBotId
    ? null
    : params.get("disk") === space.id
      ? params.get("grantBot")
      : null;
  const [q, search] = useState("");
  const [tick, refresh] = useState(0);
  useEffect(() => {
    void request<{ targets: Member[] }>("members", { space: space.id })
      .then((r) => {
        const rows = r.targets ?? [];
        if (focusBotId && !rows.some((m) => m.kind === "bot" && m.id === focusBotId)) {
          set([
            ...rows,
            {
              id: focusBotId,
              name: focusBotName?.trim() || "当前助手",
              role: null,
              kind: "bot",
              officer: false,
            },
          ]);
          return;
        }
        set(rows);
      })
      .catch((e) => fail(failure(e)));
  }, [request, space, tick, focusBotId, focusBotName]);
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
      {!focusBotId && (
        <Input
          aria-label={space.kind === "private" ? "查找私人 Bot" : "查找同事、部门和 Bot"}
          placeholder={space.kind === "private" ? "查找私人 Bot" : "查找同事、部门和 Bot"}
          value={q}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="max-h-96 overflow-auto">
        {roster.error && (
          <Button variant="outline" onClick={roster.retry}>
            重新核实 Bot 归属
          </Button>
        )}
        {targets
          .filter((m) => {
            if (focusBotId) return m.kind === "bot" && m.id === focusBotId;
            return m.name.includes(q) && (!grantBot || (m.kind === "bot" && m.id === grantBot));
          })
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
              {grantBot && !m.role ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={labels.get(m.id)?.startsWith("归属待核实")}
                  onClick={() => void save(m, "access")}
                >
                  确认授予只读权限
                </Button>
              ) : (
                <OptionSelect
                  className="w-28 shrink-0"
                  aria-label={`${m.name + (m.kind === "bot" ? `　${labels.get(m.id)}` : "")} 权限`}
                  disabled={m.kind === "bot" && labels.get(m.id)?.startsWith("归属待核实")}
                  options={roles}
                  value={m.role ?? "revoke"}
                  onValueChange={(v) => void save(m, v)}
                />
              )}
            </div>
          ))}
      </div>
    </div>
  );
}

export function BotDriveAccess({
  botId,
  spaceId,
  botName,
  editable,
}: {
  botId: string;
  spaceId: string;
  botName: string;
  editable: boolean;
}) {
  const [disk, setDisk] = useState<Space>();
  const [request, setRequest] = useState<RequestFiles>();
  const [error, fail] = useState("");
  const [ready, setReady] = useState(false);
  const allowed = Boolean(editable && botId.trim() && spaceId.trim());
  useEffect(() => {
    if (!allowed) return;
    const abort = new AbortController();
    const send = client(abort.signal, spaceId);
    fail("");
    setDisk(undefined);
    setRequest(undefined);
    setReady(false);
    void send<Directory>("catalog")
      .then((data) => {
        abort.signal.throwIfAborted();
        const found = data.spaces.find(
          (space) => space.kind === "private" && space.native === spaceId && space.authority,
        );
        if (!found) {
          fail("当前没有可管理的私人微盘。");
          return;
        }
        setDisk(found);
        setRequest(() => send);
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(failure(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setReady(true);
      });
    return () => abort.abort();
  }, [allowed, spaceId]);
  if (!allowed) return null;
  return (
    <section
      aria-label="空间微盘访问权限"
      data-testid="bot-drive-access"
      className="space-y-3 rounded-xl border bg-card/70 p-4"
    >
      <SectionHeading variant="label">空间微盘访问权限</SectionHeading>
      <p className="text-caption text-muted-foreground">
        选择「管理文件」后，该助手可在新对话回合写入本人私人微盘。撤销后立即停止访问。
      </p>
      {error && <p role="alert">{error}</p>}
      {!ready && !error ? <p role="status">正在读取空间微盘权限…</p> : null}
      {disk && request ? (
        <SpaceMembers space={disk} request={request} focusBotId={botId} focusBotName={botName} />
      ) : null}
    </section>
  );
}
