import { recheckSessionOnUnauthorized, withSpaceHeaders } from "../../lib/query/rpc";

export type Folder = { id: string; name: string; parent: string | null; folder: boolean };
export type Item = Folder & { size: number; media: string; modified: string };
export type Page = { rows: Item[]; folders: Folder[]; used?: number; quota?: number };
export type Role = "access" | "manage";
export type Member = {
  id: string;
  name: string;
  role: Role | null;
  kind: "user" | "bot" | "department";
  officer: boolean;
};
export type Space = {
  id: string;
  name: string;
  // Links may come from an older catalog. Only validated local kinds can open a disk.
  kind: string;
  permission: Role;
  authority: boolean;
  owner_access: boolean;
  native: string | null;
  used: number;
  quota: number;
  // Optional backend flags for leftover ai-org disks. Never infer history from `used`.
  legacyFiles?: boolean;
  historical?: boolean;
  hasFiles?: boolean;
  readonlyLegacy?: boolean;
  entryCount?: number;
};
export type Directory = {
  configuredProjects?: string[];
  spaces: Space[];
  org: string;
  uid: string;
  createCompany: boolean;
};
export type RequestFiles = <T>(
  op: string,
  body?: object,
  localCompatibilityFlag?: false,
) => Promise<T>;
export function client(signal: AbortSignal, spaceId?: string | null): RequestFiles {
  return async <T>(op: string, body: object = {}): Promise<T> => {
    const response = await fetch(`/api/v1/torchling/file-spaces/${op}`, {
      method: "POST",
      headers: withSpaceHeaders({ "Content-Type": "application/json" }, spaceId),
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      if (response.status === 401) recheckSessionOnUnauthorized(401);
      const payload = (await response.json().catch(() => ({ error: "请求未完成" }))) as {
        error?: string;
        code?: string;
      };
      const failure = Object.assign(Error(payload?.error ?? payload?.code ?? "请求未完成"), {
        status: response.status,
        code: payload?.code,
      });
      throw failure;
    }
    const value =
      op === "read" || op === "thumbnail" ? await response.blob() : await response.json();
    signal.throwIfAborted();
    return value;
  };
}
export const formatSize = (size: number) => {
  const unit = size < 1024 ? 0 : size < 1048576 ? 1 : size < 1073741824 ? 2 : 3;
  return `${Number((size / 1024 ** unit).toFixed(1))} ${["B", "KiB", "MiB", "GiB"][unit]}`;
};
export function ancestors(folders: Folder[], id: string | null) {
  const trail: Folder[] = [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const seen = new Set<string>();
  let next = id;
  while (next && !seen.has(next)) {
    seen.add(next);
    const folder = byId.get(next);
    if (!folder) break;
    trail.unshift(folder);
    next = folder.parent;
  }
  return trail;
}
export const fileParams = (space: Space) => ({ space: space.id });
export const physicalSpaceKinds = ["company", "project", "private"] as const;
export const catalogSpaceKinds = ["company", "project", "private", "ai-org"] as const;
export const privateOrgTabs = [
  ["files", "微盘文件"],
  ["board", "看板"],
  ["knowledge", "知识库记忆"],
  ["usage", "预算用量"],
] as const;
export function privateFileSpace(spaces: readonly Space[]) {
  return spaces.find((space) => space.kind === "private");
}
export function aiOrgDisks(spaces: readonly Space[]) {
  return spaces.filter((space) => space.kind === "ai-org");
}
export function catalogHasLegacyFiles(space: Space) {
  return (
    space.legacyFiles === true ||
    space.historical === true ||
    space.hasFiles === true ||
    space.readonlyLegacy === true ||
    (typeof space.entryCount === "number" && space.entryCount > 0)
  );
}
export function pageHasEntries(page?: Pick<Page, "rows" | "folders"> | null) {
  return Boolean(page && (page.rows.length > 0 || page.folders.length > 0));
}
export function sharedPrivateOrgFilesLink(fileSpaceId: string, orgSpaceId: string) {
  const params = new URLSearchParams();
  params.set("disk", fileSpaceId);
  params.set("orgSpaceId", orgSpaceId);
  return `/w/space/private?${params}`;
}
export function orgModuleLink(tab: "board" | "knowledge" | "usage", orgSpaceId: string) {
  return `/w/space/${tab}?spaceId=${encodeURIComponent(orgSpaceId)}`;
}
export function legacyAiOrgHistoryLink(diskId: string, orgSpaceId?: string | null) {
  const params = new URLSearchParams();
  params.set("disk", diskId);
  params.set("history", "1");
  if (orgSpaceId) params.set("orgSpaceId", orgSpaceId);
  return `/w/space/ai-org?${params}`;
}
export function spaceLink(
  space: Pick<Space, "id" | "kind">,
  parent?: string | null,
  view?: string,
  q?: string,
) {
  const section = view || space.kind;
  if (!["private", "project", "company", "ai-org", "recent", "trash"].includes(section))
    return "/w/space/board";
  const params = new URLSearchParams();
  params.set("disk", space.id);
  if (parent) params.set("folder", parent);
  if (q) params.set("q", q);
  return `/w/space/${section}${params.size ? `?${params}` : ""}`;
}
export function failure(e: unknown) {
  const message = e instanceof Error ? e.message.trim() : "";
  if (e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message))
    return "网络连接异常，请重试。";
  if ((e instanceof Error && e.name === "TimeoutError") || /timed? ?out/i.test(message))
    return "请求超时，请重试。";
  switch (message) {
    case "DOC_ACCESS_REVOKED":
    case "SOURCE_FENCE_STALE":
      return "访问权限已失效，请重新加载。";
    case "WRITE_DOWNGRADED_READONLY":
      return "当前只有查看权限，无法修改文件。";
    case "DOC_ENGINE_UNAVAILABLE":
    case "SOURCE_UNAVAILABLE":
      return "文件服务暂不可用，请稍后重试。";
    case "DOC_REVISION_CONFLICT":
      return "文件已更新，请重新加载后再修改。";
    default:
      return /\p{Script=Han}/u.test(message) && !/[A-Z]+_[A-Z_]+/.test(message)
        ? message
        : "操作失败，请重试。";
  }
}
