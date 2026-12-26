// @vitest-environment jsdom
import { Blob, File } from "node:buffer";
import { webcrypto } from "node:crypto";
import { CreateBotInput } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { CreateBotDialog } from "../pages/shell/bots/create-bot-dialog";
import { Dialogue } from "../pages/torchling/Dialogue";
import { DialogueDetails } from "../pages/torchling/dialogue-files";
import type { Directory } from "./directory";
import { groupSpace, Messages } from "./Messages";

const home = { id: "home", kind: "private", name: "私人空间" };
const company = { id: "company", kind: "shared", name: "企业", manager: false };
const project = { id: "team", kind: "project", name: "设计组" };
const data: Directory = {
  uid: "me",
  admin: false,
  spaces: [],
  people: [],
  publicBots: [],
  bots: [],
};
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
vi.mock("./workspace-context", () => ({ useWorkspace: () => ({ data, activeSpaceId: "home" }) }));
vi.mock("../lib/calls/voice-consent", () => ({ promptDataConsent: vi.fn() }));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("Blob", Blob);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", request.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function until(check: () => void) {
  await vi.waitFor(async () => {
    await act(flush);
    check();
  });
}
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === text || b.getAttribute("aria-label") === text,
  );
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
}
async function enter(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function Location() {
  return <output>{useLocation().search}</output>;
}
async function openGroups(spaces: Directory["spaces"]) {
  data.spaces = spaces;
  request.mockImplementation(async (url, init) => {
    if (String(url).endsWith("/candidates")) return Response.json({ humans: [], bots: [] });
    if (init?.method === "POST") return Response.json({ groupId: "g" });
    if (String(url).startsWith("/api/torchling/groups/g"))
      return Response.json({}, { status: 403 });
    return Response.json({
      uid: "me",
      items: [],
      personal: [],
      organizations: [],
      supervision: [],
      spaces: [],
      invitations: [],
    });
  });
  await act(async () =>
    root.render(
      <QueryUserProvider value="me">
        <SpaceRpcProvider spaceId="home">
          <MemoryRouter initialEntries={["/w/messages?spaceId=home"]}>
            <Messages />
            <Location />
          </MemoryRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await click("发起会话");
  await click("创建群");
}
it("pins a private launch to the enterprise directory through candidate reads, submit and return", async () => {
  await openGroups([home, project, company]);
  await until(() =>
    expect(request.mock.calls.some(([url]) => String(url).endsWith("/candidates"))).toBe(true),
  );
  await enter('[aria-label="群名称"]', "方案讨论");
  await click("创建");
  await until(() =>
    expect(host.querySelector("output")?.textContent).toBe("?group=g&spaceId=company"),
  );
  const calls = request.mock.calls.filter(([url]) =>
    String(url).startsWith("/api/torchling/groups"),
  );
  expect(calls.some(([, init]) => init?.method === "POST")).toBe(true);
  for (const [url, init] of calls)
    expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe(
      url === "/api/torchling/groups/inbox" ? null : "company",
    );
  expect(root.queryClient.getQueryData(["torchling", "groups", "me", "home"])).toBeUndefined();
});
it("preserves explicit projects and does not infer a group from an unknown space or ambiguous directory", () => {
  expect(groupSpace([home, company, project], "team")).toBe("team");
  expect(groupSpace([home, company], "removed")).toBeNull();
  expect(groupSpace([home, company, { ...company, id: "second" }], null)).toBeNull();
});
it("requires selection when only projects are available", async () => {
  await openGroups([home, project]);
  expect(document.body.textContent).toContain("没有可用的企业共享空间");
  expect(
    request.mock.calls.filter(([url]) => String(url).includes("/groups")).map(([url]) => url),
  ).toEqual(["/api/torchling/groups/inbox"]);
  await click(project.name);
  await until(() =>
    expect(
      request.mock.calls.some(
        ([url, init]) =>
          String(url).endsWith("/candidates") &&
          new Headers(init?.headers).get("x-rakazo-space-id") === "team",
      ),
    ).toBe(true),
  );
});

it("persists a private studio choice without pinning an older client's default", async () => {
  const create = vi.fn(async () => {});
  await act(async () =>
    root.render(
      <CreateBotDialog privateBot avatarSet="organic" onCreate={create} onCancel={vi.fn()} />,
    ),
  );
  await enter("input[required]", "助理");
  await click("自定义 Bot 头像");
  expect(document.querySelector('[aria-label="楔形"]')).toBeTruthy();
  expect(document.querySelector('[aria-label="wedge"]')).toBeNull();
  await click("炬灵");
  await click("工程");
  await click("完成");
  await click("创建");
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ name: "助理", color: "#00AFA0", selectedAvatarSet: "rakazo" }),
    expect.anything(),
  );
  expect(
    CreateBotInput.parse({ name: "旧版", avatarSet: "organic" }).selectedAvatarSet,
  ).toBeUndefined();
  expect(CreateBotInput.safeParse({ name: "助理", selectedAvatarSet: "unknown" }).success).toBe(
    false,
  );
});

it("exposes a single picker in the composer and publishes a direct attachment once via POST", async () => {
  request.mockImplementation(async (url, init) => {
    if (String(url).endsWith("/init")) {
      const body = JSON.parse(String(init?.body));
      return Response.json({
        ...body,
        uploadId: "upload",
        status: "open",
        chunkSizeBytes: body.preferredChunkSize,
        totalChunks: 1,
        receivedChunks: [],
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      });
    }
    if (String(url).endsWith("/complete")) return Response.json({ docId: "doc" });
    if (String(url).includes("/chunks/")) return Response.json({ ok: true });
    return Response.json({ uid: "me", messages: [] });
  });
  await act(async () =>
    root.render(
      <MemoryRouter>
        <SpaceRpcProvider spaceId="home">
          <Dialogue uid="me" peer="peer" />
          <DialogueDetails uid="me" peer="peer" />
        </SpaceRpcProvider>
      </MemoryRouter>,
    ),
  );
  await until(() => expect(host.textContent).toContain("聊过的文件会汇总在这里，方便查找和下载"));
  const section = host.querySelector('[aria-label="会话文件"]')!;
  expect(section.querySelector("input,button")).toBeNull();
  expect(host.textContent).not.toContain("制品");
  expect(host.querySelectorAll('input[type="file"]')).toHaveLength(1);
  expect(host.querySelector('form [aria-label="发送本地文件"]')).toBeTruthy();
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File([new Uint8Array(600000)], "示例.pdf");
  Object.defineProperty(picker, "files", { value: [file] });
  await act(async () => {
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await until(() =>
    expect(request.mock.calls.some(([url]) => String(url).endsWith("/complete"))).toBe(true),
  );
  const writes = request.mock.calls.filter(([, init]) => init?.method);
  expect(writes).toHaveLength(3);
  expect(JSON.parse(String(writes[0]![1]?.body))).toMatchObject({
    ownerKind: "direct_dialogue",
    ownerObjectId: "peer",
  });
  for (const [, init] of writes) {
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("home");
  }
  expect(new Headers(writes[1]![1]?.headers).get("x-chunk-sha256")).toMatch(/^[a-f0-9]{64}$/);
});
