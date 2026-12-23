import { withSpaceHeaders } from "../../lib/query/rpc";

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
export type Drive = {
  configured: boolean;
  label: string;
  bound: boolean;
  version: string | null;
  setup?: string;
  callback?: string | null;
  bots: Array<{ id: string; name: string; role: Role | null; root: string | null }>;
};
export type Space = {
  id: string;
  name: string;
  kind: "private" | "project" | "company" | "ai-org" | "drive";
  permission: Role;
  authority: boolean;
  owner_access: boolean;
  native: string | null;
  used: number;
  quota: number;
};
export type Directory = {
  configuredProjects?: string[];
  spaces: Space[];
  org: string;
  uid: string;
  createCompany: boolean;
};
export type RequestFiles = <T>(op: string, body?: object, external?: boolean) => Promise<T>;
export function client(signal: AbortSignal, spaceId?: string | null): RequestFiles {
  return async <T>(op: string, body: object = {}, external = false): Promise<T> => {
    const response = await fetch(
      "/api/v1/torchling/" + (external ? "storage/" : "file-spaces/") + op,
      {
        method: "POST",
        headers: withSpaceHeaders({ "Content-Type": "application/json" }, spaceId),
        cache: "no-store",
        signal,
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: "请求未完成" }));
      throw Error(error?.error ?? error?.code ?? "请求未完成");
    }
    const value =
      op === "read" || op === "thumbnail" ? await response.blob() : await response.json();
    signal.throwIfAborted();
    return value;
  };
}
export const formatSize = (size: number) => {
  const unit = size < 1024 ? 0 : size < 1048576 ? 1 : size < 1073741824 ? 2 : 3;
  return Number((size / 1024 ** unit).toFixed(1)) + " " + ["B", "KiB", "MiB", "GiB"][unit];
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
export function payload(blob: Blob): Promise<string> {
  if (blob.size > 16777216) throw Error("单个文件最大 16 MiB");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(Error("文件读取失败"));
    reader.readAsDataURL(blob);
  });
}
export const fileParams = (space: Space) =>
  space.kind === "drive" ? { version: space.id } : { space: space.id };
export function spaceLink(space: Space, parent?: string | null, view?: string, q?: string) {
  const params = new URLSearchParams();
  if (space.kind !== "drive" || view) params.set("disk", space.id);
  if (parent) params.set("folder", parent);
  if (q) params.set("q", q);
  return "/w/space/" + (view || space.kind) + (params.size ? "?" + params : "");
}
export function failure(e: unknown) {
  const message = e instanceof Error ? e.message.trim() : "";
  if (e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(message))
    return "网络连接异常，请重试。";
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
