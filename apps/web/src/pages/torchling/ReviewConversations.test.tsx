// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { ConversationPanel, useConversationPanel } from "./ConversationPanel";
import { ReviewConversations, useReviewBots } from "./ReviewConversations";

let container: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const authorized = { reviewer: true, canSend: false, readOnly: true };
const target = { ...authorized, id: "b1", name: "受众外岗位" };
const conversation = { ...authorized, id: "c1", name: "小夏" };
const content = () =>
  Response.json({
    ...authorized,
    bot: "b1",
    conversation: "c1",
    turns: [{ id: "3", text: "保密问题", answer: "保密回答", createdAt: new Date().toISOString() }],
  });
const request = vi.fn<typeof fetch>();
let granted = true;
let result: () => Promise<Response>;
function Host() {
  const data = useReviewBots("u1", "s1");
  return (
    <ReviewConversations
      uid="u1"
      bot={data.bots[0]}
      checking={data.checking}
      space="s1"
      back={() => {}}
      refresh={data.refresh}
    />
  );
}
beforeEach(() => {
  notifyManager.setScheduler((callback) => callback());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
  granted = true;
  result = async () => content();
  request.mockReset().mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/review-bots"))
      return granted
        ? Response.json({ bots: [{ ...target, canSend: true, name: "可写岗位" }, target] })
        : new Response(null, { status: 403 });
    if (url.endsWith("/private-chat/directory"))
      return Response.json({
        ...authorized,
        bot: "b1",
        conversations: [
          conversation,
          { ...conversation, id: "c2", name: "不可查", readOnly: false },
        ],
      });
    if (url.endsWith("/private-chat/review")) return result();
    if (url.endsWith("/directory/c1"))
      return Response.json({ ...authorized, bot: "b1", conversation: { id: "c1", name: "小夏" } });
    throw Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", request);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  root.queryClient.clear();
  vi.unstubAllGlobals();
  notifyManager.setScheduler(defaultScheduler);
});
function button(label: string) {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === label)!;
}
async function inspect() {
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <Host />
      </QueryUserProvider>,
    ),
  );
  expect(container.textContent).toMatch(/指定查阅.*只读模式.*受众外岗位/);
  expect(container.textContent).not.toMatch(/不可查|可写岗位|发送|转任务|上传/);
  await act(async () => button("小夏").click());
  expect(button("查阅记录").disabled).toBe(true);
  expect(container.querySelectorAll("input,textarea,[contenteditable=true]")).toHaveLength(1);
  const input = container.querySelector<HTMLInputElement>('[aria-label="查阅原因"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      " 调查反馈 ",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("查阅记录").click());
  const writes = request.mock.calls.filter(([, options]) => options?.method === "POST");
  expect(writes).toHaveLength(1);
  expect(String(writes[0]?.[0])).toMatch(/company-bots\/b1\/private-chat\/review$/);
  expect(JSON.parse(String(writes[0]?.[1]?.body))).toEqual({
    conversation: "c1",
    reason: "调查反馈",
  });
}
it("lets a designated reader outside the audience audit a conversation and clears it on a revoke signal", async () => {
  await inspect();
  expect(container.textContent).toContain("保密回答");
  granted = false;
  await act(async () => {
    await root.queryClient.invalidateQueries({ queryKey: ["torchling", "directory", "u1"] });
  });
  expect(container.textContent).toContain("查阅权限已失效");
  expect(container.textContent).not.toMatch(/保密|小夏|受众外岗位|调查反馈/);
  expect(container.querySelector("input")).toBeNull();
  expect(
    root.queryClient.getQueryData(["torchling", "directory", "u1", "review-bots", "s1"]),
  ).toEqual([]);
  expect(
    root.queryClient.getQueryData(["torchling", "review-directory", "u1", "s1", "b1"]),
  ).toBeUndefined();
});
it("drops a late audit response after a page restores without the grant", async () => {
  const old = deferred<Response>();
  result = () => old.promise;
  await inspect();
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(container.textContent).not.toContain("小夏");
  granted = false;
  await act(async () => {
    window.dispatchEvent(new Event("pageshow"));
  });
  await act(async () => old.resolve(content()));
  expect(container.textContent).toContain("查阅权限已失效");
  expect(container.textContent).not.toMatch(/保密|小夏|受众外岗位/);
});
it("uses the oldest turn as before and drops the entire reader on a 403 from audit", async () => {
  result = async () =>
    Response.json({
      ...authorized,
      bot: "b1",
      conversation: "c1",
      turns: Array.from({ length: 60 }, (_, i) => ({
        id: String(i + 7),
        text: "保密问题",
        answer: "保密回答",
        createdAt: new Date().toISOString(),
      })),
    });
  await inspect();
  expect(container.querySelectorAll("article")).toHaveLength(60);
  result = async () => new Response(null, { status: 403 });
  await act(async () => button("加载更早消息").click());
  const audit = request.mock.calls.filter(([, opts]) => opts?.method === "POST");
  expect(JSON.parse(String(audit.at(-1)?.[1]?.body))).toEqual({
    conversation: "c1",
    reason: "调查反馈",
    before: "7",
  });
  expect(container.textContent).toContain("查阅权限已失效");
  expect(container.textContent).not.toMatch(/保密|小夏|受众外岗位/);
  expect(
    root.queryClient.getQueryData(["torchling", "directory", "u1", "review-bots", "s1"]),
  ).toEqual([]);
});
function CompactPanel({ name }: { name: string }) {
  const panel = useConversationPanel();
  return (
    <>
      <button type="button" onClick={() => panel.setOpen(true)}>
        {name}
      </button>
      <ConversationPanel panel={panel} title={name}>
        <aside>抽屉已展开</aside>
      </ConversationPanel>
    </>
  );
}
it.each(["群成员", "会话资料"])("opens %s in a visible dialog on narrow screens", async (name) => {
  vi.stubGlobal("matchMedia", () => Object.assign(new EventTarget(), { matches: true }));
  await act(async () => root.render(<CompactPanel name={name} />));
  expect(document.body.textContent).not.toContain("抽屉已展开");
  await act(async () => button(name).click());
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("抽屉已展开");
  expect(dialog?.closest('[hidden],[aria-hidden="true"]')).toBeNull();
});
