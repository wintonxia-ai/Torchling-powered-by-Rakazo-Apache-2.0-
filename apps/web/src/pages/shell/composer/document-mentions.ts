import type { Directory, Member, Page } from "../../../shell-v3/file-spaces/client";
import { client, spaceLink } from "../../../shell-v3/file-spaces/client";

type Target = { uid: string; spaceId: string; botId: string };
export type DocumentReference = { spaceId: string; documentId: string; revision: string };
export type Choice = DocumentReference & { name: string; link: string };

export async function readableDocuments(target: Target, signal: AbortSignal, q = "") {
  const request = client(signal, target.spaceId);
  const directory = await request<Directory>("catalog");
  if (directory.uid !== target.uid) throw Error("账号已切换");
  const drive = directory.spaces.find(
    (d) => d.native === target.spaceId && d.kind === "private" && d.authority,
  );
  if (!drive) return [];
  // The members endpoint also excludes grants predating private access controls.
  const { targets } = await request<{ targets: Member[] }>("members", { space: drive.id });
  if (
    !targets.some(
      (m) =>
        m.kind === "bot" && m.id === target.botId && (m.role === "access" || m.role === "manage"),
    )
  )
    return [];
  const page = await request<Page>("list", { space: drive.id, parent: null, q, view: "normal" });
  return page.rows.flatMap((row): Choice[] => {
    if (
      row.folder ||
      !("docId" in row) ||
      typeof row.docId !== "string" ||
      !row.docId ||
      !("revisionId" in row) ||
      typeof row.revisionId !== "string" ||
      !row.revisionId
    )
      return [];
    const ref = { spaceId: target.spaceId, documentId: row.docId, revision: row.revisionId };
    const link = spaceLink(drive, row.parent, undefined, row.name) + "&" + new URLSearchParams(ref);
    return [{ ...ref, name: row.name, link }];
  });
}
export function documentText(doc: Choice) {
  return `[@文档 ${doc.name.replace(/[[\]\\\r\n]/g, " ")}](${doc.link})`;
}
// Only references are sent. Never turn a pasted ID into a read ticket or fetch content.
export async function checkDocuments(text: string, target?: Target) {
  const tokens = text.match(/\[@文档 [^\]\n]*\]\(\/w\/space\/private\?[^)\s]+\)/gu) ?? [];
  if (!tokens.length && !text.includes("/w/space/private?") && !text.includes("[@文档 ")) return;
  if (
    !target ||
    tokens.length !== text.split("/w/space/private?").length - 1 ||
    !tokens.length ||
    tokens.length > 10
  )
    throw Error("文档只可在原私人会话中引用。");
  const signal = AbortSignal.timeout(10000);
  for (const token of tokens) {
    const ref = new URL(token.slice(token.indexOf("](") + 2, -1), window.location.origin);
    if (ref.searchParams.get("spaceId") !== target.spaceId) throw Error("文档不属于当前空间。");
    const docs = await readableDocuments(target, signal, ref.searchParams.get("q") ?? "");
    if (!docs.some((d) => documentText(d) === token))
      throw Error("文档权限或版本已变化，请重新选择。");
  }
}
