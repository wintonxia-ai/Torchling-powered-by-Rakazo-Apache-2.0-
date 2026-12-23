// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { DeskContext } from "../../../shell-v3/workbench/target";
import { useQuickBar } from "../composer-v4/useQuickBar";
import { DocumentMentionPicker } from "./DocumentMentionPicker";

vi.hoisted(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
});
const refetch = vi.fn();
vi.mock("../../torchling/permissions/client", () => ({
  usePolicy: () => ({ query: { data: { skills: [], connectors: [] }, refetch } }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
});
const change = vi.fn();
function Bar({ draftKey, composing }: { draftKey: string; composing: boolean }) {
  const text = "查看@后续";
  const bar = useQuickBar({
    text,
    caret: 3,
    composing,
    botId: draftKey.startsWith("bot:") ? "bot" : undefined,
    field: { current: null },
    change,
  });
  return (
    <DocumentMentionPicker
      toolbar={bar.toolbar}
      mention={bar.documentMention}
      draft={text}
      draftKey={draftKey}
      change={change}
    />
  );
}

it("waits for IME commit, checks private space and Bot reader permission and inserts at the caret", async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  let granted = false;
  const request = vi.fn(async (_url: string) =>
    Response.json({
      uid: "me",
      hasAccess: granted,
      rows: granted
        ? [
            {
              disk: "disk",
              kind: "private",
              native: "space",
              driveName: "私人",
              docId: "doc",
              revisionId: "v1",
              parent: null,
              name: "周报.md",
              folder: null,
            },
          ]
        : [],
    }),
  );
  vi.stubGlobal("fetch", request);
  const render = (mode: string, composing = false, draftKey = "bot:bot", spaceId = "space") =>
    act(async () => {
      root.render(
        <DeskContext.Provider
          value={{ uid: "me", spaceId: "space", card: { botId: "bot", spaceId, mode } } as never}
        >
          <Bar draftKey={draftKey} composing={composing} />
        </DeskContext.Provider>,
      );
    });
  try {
    await render("organization");
    await render("supervision");
    await render("private", false, "group:group");
    await render("private", false, "bot:bot", "other");
    await render("private", true);
    expect(request.mock.calls.filter(([url]) => url.includes("file-spaces"))).toHaveLength(0);
    expect(host.textContent).not.toContain("@文档");
    await render("private");
    await vi.waitFor(() => expect(host.textContent).toContain("暂无读取权限"));
    expect(request.mock.calls[0]?.[0]).toContain("/file-spaces/mention-search?botId=bot&");
    expect(host.textContent).not.toContain("周报.md");
    await render("private", true);
    granted = true;
    await render("private");
    await vi.waitFor(() => expect(host.textContent).toContain("周报.md"));
    expect(host.querySelector('[aria-label="可引用文档"]')).toBeTruthy();
    await act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "周报.md")!.click(),
    );
    const [draft, caret] = change.mock.calls.at(-1)!;
    expect(draft).toMatch(
      /^查看\[@文档 周报.md\].+spaceId=space&documentId=doc&revision=v1&nativeSpaceId=space\) 后续$/u,
    );
    expect(draft.slice(caret)).toBe("后续");
    await render("supervision");
    expect(host.textContent).not.toContain("周报.md");
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
  }
});
