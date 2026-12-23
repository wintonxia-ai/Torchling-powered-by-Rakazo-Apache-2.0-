// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { checkDocuments, documentText, readableDocuments } from "./document-mentions";

const actor = { uid: "me", spaceId: "mine", botId: "second" };
const row = {
  disk: "disk",
  kind: "private",
  native: "mine",
  docId: "draft",
  revisionId: "rev",
  name: "项目文稿.md",
  parent: null,
  driveName: "私人",
  folder: null,
};
function files(uid = "me", kind = "private") {
  const fetch = vi.fn(async (url: string) =>
    Response.json({
      uid,
      hasAccess: !url.includes("ungranted"),
      rows: url.includes("ungranted") ? [] : [{ ...row, kind }],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());
it("links a readable revision in the selected private space and rechecks it before sending", async () => {
  const request = files();
  const docs = await readableDocuments(actor, new AbortController().signal);
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({ spaceId: "mine", documentId: "draft", revision: "rev" });
  const text = documentText(docs[0]!);
  expect(text).toContain("[@文档 项目文稿.md]");
  await checkDocuments(text, actor);
  expect(request).toHaveBeenCalledTimes(2);
  await expect(checkDocuments(text)).rejects.toThrow("私人会话");
  await expect(
    checkDocuments(text.replace("revision=rev", "revision=forged"), actor),
  ).rejects.toThrow("版本");
  await expect(
    checkDocuments(text.replace("spaceId=mine", "spaceId=other"), actor),
  ).rejects.toThrow("当前空间");
  await expect(
    checkDocuments(text.replace("documentId=draft", "documentId=other"), actor),
  ).rejects.toThrow("权限");
});
it("rejects changed accounts and omits inaccessible or foreign drives", async () => {
  const checks = files();
  expect(
    await readableDocuments({ ...actor, botId: "ungranted" }, new AbortController().signal),
  ).toEqual([]);
  expect(checks).toHaveBeenCalledTimes(1);
  files("another");
  await expect(readableDocuments(actor, new AbortController().signal)).rejects.toThrow("账号");
  for (const kind of ["project", "company"]) {
    files("me", kind);
    const found = await readableDocuments(actor, new AbortController().signal);
    expect(found[0]?.link).toContain(`/w/space/${kind}`);
    await checkDocuments(documentText(found[0]!), actor);
  }
});
