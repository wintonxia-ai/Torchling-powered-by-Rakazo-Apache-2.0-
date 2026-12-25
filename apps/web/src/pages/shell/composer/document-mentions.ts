import { recheckSessionOnUnauthorized } from "../../../lib/query/rpc";
import { client, spaceLink } from "../../../shell-v3/file-spaces/client";

export type DocumentTarget = {
  uid: string;
  spaceId: string;
  botId: string;
  assignmentId?: string;
};
type Target = DocumentTarget;
export type DocumentReference = {
  spaceId: string;
  documentId: string;
  revision: string;
  disk: string;
  nativeSpaceId: string | null;
};
export type Choice = DocumentReference & {
  name: string;
  link: string;
  group: string;
  location: string;
};
type Row = {
  disk: string;
  kind: string;
  driveName: string;
  native: string | null;
  docId: string;
  revisionId: string;
  name: string;
  parent: string | null;
  folder: string | null;
};
type Search = {
  uid: string;
  rows: Row[];
  hasAccess: boolean;
  grant?: { id: string; kind: string };
};
const groups: Record<string, string> = { company: "企业公共", project: "项目", private: "私人" };
function choice(target: Target, row: Row): Choice {
  const ref = {
    spaceId: target.spaceId,
    documentId: row.docId,
    revision: row.revisionId,
    disk: row.disk,
    nativeSpaceId: row.native,
  };
  const link =
    spaceLink({ id: row.disk, kind: row.kind }, row.parent, undefined, row.name) +
    "&" +
    new URLSearchParams({
      spaceId: ref.spaceId,
      documentId: row.docId,
      revision: row.revisionId,
      nativeSpaceId: row.native ?? "",
    });
  return {
    ...ref,
    link,
    name: row.name,
    group: groups[row.kind] ?? "微盘",
    location: `${row.driveName} / ${row.folder || "根目录"}`,
  };
}
export async function searchDocuments(target: Target, signal: AbortSignal, q = "", offset = 0) {
  const params = new URLSearchParams({
    botId: target.botId,
    q,
    offset: String(offset),
    ...(target.assignmentId ? { assignmentId: target.assignmentId } : {}),
  });
  const response = await fetch(`/api/v1/torchling/file-spaces/mention-search?${params}`, {
    headers: { "x-rakazo-space-id": target.spaceId },
    signal,
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
  });
  if (response.status === 401) recheckSessionOnUnauthorized(401);
  if (!response.ok) throw Error("文档搜索暂不可用");
  const page: Search = await response.json();
  signal.throwIfAborted();
  if (page.uid !== target.uid) throw Error("账号已切换");
  const grant =
    page.grant &&
    `${spaceLink(page.grant)}&${new URLSearchParams({ grantBot: target.botId, role: "access" })}`;
  return { choices: page.rows.map((row) => choice(target, row)), grant, hasAccess: page.hasAccess };
}
export async function readableDocuments(target: Target, signal: AbortSignal, q = "") {
  return (await searchDocuments(target, signal, q)).choices;
}
export function documentText(doc: Choice) {
  return `[@文档 ${doc.name.replace(/[[\]\\\r\n]/g, " ")}](${doc.link})`;
}
export async function checkDocuments(text: string, target?: Target) {
  const tokens =
    text.match(/\[@文档 [^\]\n]*\]\(\/w\/space\/(?:private|company|project)\?[^)\s]+\)/gu) ?? [];
  if (!text.includes("[@文档 ")) return;
  if (
    !target ||
    !tokens.length ||
    tokens.length > 10 ||
    tokens.length !== text.split("[@文档 ").length - 1
  )
    throw Error("文档只可在原私人会话中引用。");
  const signal = AbortSignal.timeout(10000);
  for (const token of tokens) {
    const ref = new URL(token.slice(token.indexOf("](") + 2, -1), window.location.origin)
      .searchParams;
    if (ref.get("spaceId") !== target.spaceId) throw Error("文档不属于当前空间。");
    const body = {
      botId: target.botId,
      ...(target.assignmentId ? { assignmentId: target.assignmentId } : {}),
      disk: ref.get("disk"),
      documentId: ref.get("documentId"),
      revision: ref.get("revision"),
      nativeSpaceId: ref.has("nativeSpaceId") ? ref.get("nativeSpaceId") || null : target.spaceId,
    };
    const page = await client(signal, target.spaceId)<Search>("mention-resolve", body);
    const row = page.rows[0];
    if (page.uid !== target.uid || !row) throw Error("文档权限或版本已变化，请重新选择。");
    const expected = documentText(choice(target, row));
    if (
      expected !== token &&
      !(
        row.kind === "private" &&
        !ref.has("nativeSpaceId") &&
        expected.replace(/&nativeSpaceId=[^)]*/, "") === token
      )
    )
      throw Error("文档权限或版本已变化，请重新选择。");
  }
}
