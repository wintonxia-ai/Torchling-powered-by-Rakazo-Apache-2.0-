import { IDENTITY_CONFIRMATION_REQUIRED } from "@rakazo/contracts";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";

export const folders = {
  drafts: "草稿区",
  contracts: "合同",
  suppliers: "供应商",
  ledgers: "台账区",
  receipts: "凭证原件",
};
export type Folder = keyof typeof folders;
export type Settings = {
  writeMode: "none" | "scoped_ledger_write";
  allowedFolders: Folder[];
  maxBytesPerWrite: number;
};
export type Policy = Settings & { version: number; allowedExtensions: string[] };
export const defaults: Settings = {
  writeMode: "none",
  allowedFolders: ["drafts", "ledgers"],
  maxBytesPerWrite: 2097152,
};
export type Scope = { uid: string; home: string };
export type Post = Scope & { bot: string };
export type Team = Scope & { team: string };
export type Linked = {
  publicBotId: string;
  name: string;
  aliasRole: string;
  sourceFileSpaceId: string;
  status: "active" | "source_retired";
  version: number;
  linkedAt: string;
  retiredAt: string | null;
};
export type Candidate = Pick<Linked, "publicBotId" | "name"> &
  Pick<Settings, "writeMode"> & { responsibilities: string | null };
export type Receipt = {
  entryId: string;
  fileId: string;
  fileName: string;
  folder: string;
  recordedAt: string;
  contentSha256: string;
  bytes: number;
  sanitizedFormulaCount: number;
  duplicate: boolean;
  rowStatus?: "pending" | "reversal" | "confirmed";
  amount?: number;
  pendingCount?: number;
  relatesTo?: string;
  draftFileId?: string;
  draftName?: string;
};
export type Draft = Receipt & {
  content: string;
  media: string;
  workId: string | null;
  requestId: string | null;
};
export type Catalog = {
  uid: string;
  admin: boolean;
  canDecideBot: boolean;
  requests: {
    id: string;
    kind: string;
    applicant: string;
    state: string;
    result_id: string | null;
  }[];
};
export type FileItem = {
  id: string;
  name: string;
  parent: string | null;
  folder: boolean;
  modified: string;
  media: string | null;
  size: number;
  active: boolean;
};
export type Mount = {
  id: string;
  kind: "public-bot";
  native: string;
  name: string;
  permission: "access";
  authority: false;
  owner_access: false;
};
export type Contract = {
  type: "purchase" | "sale";
  contractNo: string;
  counterparty: string;
  subject: string;
  payment: string;
  amount: string;
};
export type Row = Record<string, string>;
export type MonthlyRow = Record<
  | "orderNo"
  | "subOrderNo"
  | "payTime"
  | "product"
  | "merchant"
  | "category"
  | "paid"
  | "refund"
  | "amount"
  | "status"
  | "key",
  string
>;
export type Mutation =
  | ({ action: "configure"; version: number } & Settings)
  | ({ action: "finalize_draft"; draftId: string; idempotencyKey: string } & Contract)
  | { action: "confirm"; entries: { confirmsEntryId: string; idempotencyKey: string }[] }
  | {
      action: "correct";
      ledgerKey: string;
      columns: string[];
      row: Row;
      idempotencyKey: string;
      reversesEntryId: string;
      replacement: { row: Row; idempotencyKey: string };
    }
  | { action: "import"; rows: MonthlyRow[] };
export type Relation =
  | { action: "link"; publicBotId: string }
  | { action: "unlink"; publicBotId: string; version: number }
  | { action: "replace"; publicBotId: string; version: number; replacementId: string };
export const ledger = (bot: string) => "public-bots/" + encodeURIComponent(bot) + "/ledger";
export const sources = (team: string) =>
  "ai-orgs/" + encodeURIComponent(team) + "/linked-public-bots";
export const keys = ({ uid, home }: Scope) => ["hybrid-org", uid, home] as const;
export const postKey = (ctx: Post) => [...keys(ctx), ledger(ctx.bot)];
export const linkKey = (ctx: Team) => [...keys(ctx), sources(ctx.team)];
export class Refusal extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
async function response(path: string, signal: AbortSignal, input?: Mutation | Relation) {
  const body = JSON.stringify(input);
  if (body && new TextEncoder().encode(body).length > 2097152)
    throw Error("请求超过 2 MiB，请分批提交。");
  const r = await fetch("/api/v1/torchling/" + path, {
    signal,
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    ...(input
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(input.action === "finalize_draft"
              ? { "Idempotency-Key": input.idempotencyKey }
              : {}),
          },
          body,
        }
      : { method: "GET" }),
  });
  if (r.status !== 200) {
    if (r.status === 401) recheckSessionOnUnauthorized(401);
    const failure = await readBoundedJsonResponse<{ error?: string; code?: string }>(
      r,
      65536,
      signal,
    );
    const proof = r.status === 403 && failure.error === "请先验证身份";
    throw new Refusal(
      failure.error || "请求未完成，请重试。",
      r.status,
      proof ? IDENTITY_CONFIRMATION_REQUIRED : failure.code,
    );
  }
  return r;
}
export async function read<T>(path: string, signal: AbortSignal) {
  const timeout = deadlineSignal(30000, signal);
  return readBoundedJsonResponse<T>(await response(path, timeout), 12 * 1024 * 1024, timeout);
}
export async function write<T>(path: string, input: Mutation | Relation) {
  const timeout = deadlineSignal(30000);
  return readBoundedJsonResponse<T>(await response(path, timeout, input), 2097152, timeout);
}
export function useRead<T>(ctx: Scope, path: string, enabled = true) {
  return useQuery({
    queryKey: [...keys(ctx), ...path.split("?")],
    gcTime: 0,
    staleTime: 0,
    retry: false,
    enabled: !!ctx.uid && !!ctx.home && enabled,
    queryFn: ({ signal }) => read<T>(path, signal),
  });
}
export function useLinks(ctx: Team) {
  return useRead<{ items: Linked[] }>(ctx, sources(ctx.team) + "?action=list", !!ctx.team);
}
export function useMounts(ctx: Scope, enabled: boolean) {
  return useQuery({
    queryKey: [...keys(ctx), "mounts"],
    gcTime: 0,
    retry: false,
    enabled,
    queryFn: async ({ signal }) => {
      const data = await read<{ uid: string; spaces: Mount[] }>("file-spaces/catalog", signal);
      if (data.uid !== ctx.uid) throw Error("账号已变化，请刷新。");
      return data.spaces.filter(
        (s) =>
          s.kind === "public-bot" &&
          s.permission === "access" &&
          s.authority === false &&
          s.owner_access === false,
      );
    },
  });
}
export function files(space: string, parent?: string) {
  return "file-spaces/list?" + new URLSearchParams(parent ? { space, parent } : { space });
}
export async function readFile(space: string, id: string, signal: AbortSignal) {
  const r = await response(
    "file-spaces/read?" + new URLSearchParams({ space, id }),
    deadlineSignal(30000, signal),
  );
  const bytes = await r.arrayBuffer();
  signal.throwIfAborted();
  if (bytes.byteLength > 16777216) throw Error("文件超过 16 MiB，暂不支持在线预览。");
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
// Reuse all keys in an unchanged operation after an ambiguous transport failure.
export function useIntent() {
  const previous = useRef<{ value: string; ids: string[] } | undefined>(undefined);
  function key(input: unknown, index = 0) {
    const value = JSON.stringify(input);
    if (previous.current?.value !== value) previous.current = { value, ids: [] };
    previous.current.ids[index] ??= crypto.randomUUID();
    return previous.current.ids[index];
  }
  key.clear = () => {
    previous.current = undefined;
  };
  return key;
}
