// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../../lib/query/query";
import { createQueryRoot } from "../../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../../lib/query/space-rpc";
import { CompanyPrivateChat } from "../CompanyPrivateChat";

vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <div>{children}</div>,
}));
vi.mock("../EnterpriseModelPicker", () => ({ EnterpriseModelPicker: () => null }));
vi.mock("../PublicBotGuide", () => ({ PublicBotGuide: () => null }));
vi.mock("../../../../lib/calls/voice-consent", () => ({ promptDataConsent: vi.fn() }));

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const request = vi.fn<typeof fetch>();
const url = "/api/v1/torchling/company-bots/bot/private-chat";
const flags = { bot: "bot", reviewer: true, readOnly: true, canSend: false };
const target = { ...flags, id: "c1", name: "合成查阅对象" };
const result = {
  ...flags,
  conversation: "c1",
  turns: [{ id: "t1", text: "合成问题", answer: "合成答案", state: "done" }],
};
const detail = { ...flags, conversation: { id: "c1", name: target.name } };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(Error("Unexpected request")));
  request
    .mockResolvedValueOnce(Response.json({ reviewer: true }, { status: 403 }))
    .mockResolvedValueOnce(
      Response.json({
        ...flags,
        conversations: [
          target,
          { ...target, id: "c2", name: "不可查阅", canSend: true },
          { ...target, id: "c3", name: "无只读授权", readOnly: false },
          { ...target, id: "c4", name: "非查阅人", reviewer: false },
        ],
      }),
    );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function click(name: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === name);
  if (!button) throw Error(`找不到操作 ${name}`);
  await act(async () => {
    button.click();
    await flush();
  });
}
async function open() {
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <SpaceRpcProvider spaceId="home">
          <CompanyPrivateChat bot="bot" name="测试岗位" openMenu={() => {}} />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await click("会话查阅");
  expect(request.mock.calls[1]?.[0]).toBe(`${url}/directory`);
  expect(host.textContent).not.toMatch(/不可查阅|无只读授权|非查阅人/);
  expect(host.querySelector('[aria-label="私聊消息"]')).toBeNull();
  await click(target.name);
  const input = host.querySelector<HTMLInputElement>('[aria-label="查看原因"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      " 合成核对 ",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("记录原因并查看");
  expect(request.mock.calls[2]?.[0]).toBe(`${url}/review`);
  expect(request.mock.calls[2]?.[1]?.method).toBe("POST");
  expect(JSON.parse(String(request.mock.calls[2]?.[1]?.body))).toEqual({
    conversation: "c1",
    reason: "合成核对",
  });
}
function cleared() {
  expect(host.textContent).not.toMatch(/合成查阅对象|合成答案|合成问题|合成核对/);
  expect(host.querySelector("input")).toBeNull();
}

it("rechecks the selected conversation after the audit and clears prior results on 403", async () => {
  request
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await open();
  expect(request.mock.calls[3]?.[0]).toBe(`${url}/directory/c1`);
  expect(request.mock.calls[3]?.[1]?.method).toBe("GET");
  expect(host.textContent).toContain("合成答案");
  await click("记录原因并查看");
  expect(host.textContent).toContain("查阅权限已失效");
  cleared();
});
it.each([
  { reviewer: false },
  { readOnly: false },
  { canSend: true },
  { bot: "other" },
  { conversation: "other" },
])("rejects a mismatched audit grant %j", async (change) => {
  request.mockResolvedValueOnce(Response.json({ ...result, ...change }));
  await open();
  expect(request).toHaveBeenCalledTimes(3);
  cleared();
});
it("discards an audited response when the final directory check refuses access", async () => {
  request
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await open();
  expect(request).toHaveBeenCalledTimes(4);
  cleared();
});
it("does not restore records from a late result after leaving the page", async () => {
  const pending = deferred<Response>();
  request.mockReturnValueOnce(pending.promise);
  await open();
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
  });
  expect(request.mock.calls[2]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json(result)));
  expect(request).toHaveBeenCalledTimes(3);
  cleared();
});
