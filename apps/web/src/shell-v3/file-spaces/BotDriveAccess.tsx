import { Button, Input, OptionSelect } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { useWorkspaceRoster } from "../../pages/auth/WorkspaceOverview";
import { useWorkspace } from "../workspace-context";
import type { Member, RequestFiles, Space } from "./client";
import { failure } from "./client";
import { botLabels } from "./labels";

const roles = [
  { value: "revoke", label: "未授权" },
  { value: "access", label: "只读" },
  { value: "manage", label: "管理文件" },
];
export function SpaceMembers({ space, request }: { space: Space; request: RequestFiles }) {
  const roster = useWorkspaceRoster(useWorkspace().data.uid, "workspaces");
  const [targets, set] = useState<Member[]>([]);
  const [error, fail] = useState("");
  const labels = botLabels(
    targets.filter((m) => m.kind === "bot"),
    roster.spaces,
  );
  const params = new URLSearchParams(window.location.search);
  const grantBot = params.get("disk") === space.id ? params.get("grantBot") : null;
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
          .filter(
            (m) => m.name.includes(q) && (!grantBot || (m.kind === "bot" && m.id === grantBot)),
          )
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
