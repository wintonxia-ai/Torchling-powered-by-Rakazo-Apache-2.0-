import { strFromU8, unzipSync } from "fflate";
export const nodes = (parent: Element | Document, name: string) =>
  Array.from(parent.getElementsByTagNameNS("*", name));
export const child = (parent: Element | Document, name: string) =>
  parent.getElementsByTagNameNS("*", name)[0];
export const attr = (node: Element | undefined, key: string) => node?.getAttribute(key) ?? "";
export const content = (el: Element) =>
  nodes(el, "t")
    .map((t) => t.textContent ?? "")
    .join("");
export function archive(bytes: ArrayBuffer) {
  let total = 0,
    entries = 0;
  const data = unzipSync(new Uint8Array(bytes), {
    filter: (item) => {
      if (!/^(?:word|ppt)\/[\w./-]+\.(?:rels|xml|png|jpe?g|gif|webp)$/i.test(item.name))
        return false;
      total += item.originalSize;
      if (++entries > 5000 || total > 128 * 1024 * 1024 || item.originalSize > 32 * 1024 * 1024)
        throw Error("文件展开过大");
      return true;
    },
  });
  const urls = new Map<string, string>();
  function xml(name: string) {
    const item = data[name];
    if (!item) throw Error("缺少文档结构");
    const text = strFromU8(item);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error("不支持外部实体");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (child(doc, "parsererror")) throw Error("文档损坏");
    return doc;
  }
  function rels(file: string) {
    const prefix = file.slice(0, file.lastIndexOf("/") + 1);
    const name = prefix + "_rels/" + file.slice(prefix.length) + ".rels";
    const links = new Map<string, { path: string; type: string }>();
    if (data[name])
      for (const rel of nodes(xml(name), "Relationship")) {
        const target = attr(rel, "Target");
        if (
          attr(rel, "TargetMode") === "External" ||
          !target ||
          target.includes(":") ||
          target.includes("\\") ||
          target.startsWith("//")
        )
          continue;
        const path = new URL(target, "https://local.invalid/" + file).pathname.slice(1);
        if (path.startsWith(file.split("/")[0] + "/") && Object.hasOwn(data, path))
          links.set(attr(rel, "Id"), { path, type: attr(rel, "Type") });
      }
    return links;
  }
  function picture(path?: string) {
    if (!path) return "";
    const bytes = data[path],
      ext = path.split(".").pop()?.toLowerCase() ?? "";
    if (!bytes || !/^(png|jpe?g|gif|webp)$/.test(ext)) return "";
    if (!urls.has(path))
      urls.set(
        path,
        URL.createObjectURL(
          new Blob([new Uint8Array(bytes)], { type: "image/" + (ext === "jpg" ? "jpeg" : ext) }),
        ),
      );
    return urls.get(path);
  }
  return {
    xml,
    rels,
    picture,
    dispose: () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    },
  };
}
export type OfficeArchive = ReturnType<typeof archive>;
export function table(el: Element) {
  return nodes(el, "tr").map((row) => nodes(row, "tc").map((tc) => content(tc)));
}
