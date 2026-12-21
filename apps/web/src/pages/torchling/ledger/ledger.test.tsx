// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { Linked } from "./api";
import { defaults, write } from "./api";
import { Drafts } from "./Drafts";
import { Entries } from "./Entries";
import { LedgerSettings, LedgerSnapshot, policyInput, validSettings } from "./LedgerSettings";
import { LinkedBots } from "./LinkedBots";
import { PublicLedger } from "./PublicLedger";
import { MountedLedgers, Preview } from "./ReadOnly";

vi.mock("@rakazo/ui-web", async (original) => ({
  ...(await original<typeof import("@rakazo/ui-web")>()),
  OptionSelect: ({
    options,
    onValueChange,
    "aria-label": name,
  }: {
    options: { value: string; label: string }[];
    onValueChange: (v: string) => void;
    "aria-label": string;
  }) => (
    <button type="button" onClick={() => onValueChange(options[0]!.value)}>
      {name}
    </button>
  ),
}));
const ctx = { uid: "owner", home: "private", bot: "post/a", team: "org" };
const id = "fd132dab-3768-4588-b102-f76a97bbaf60";
const source: Linked = {
  publicBotId: "post/a",
  name: "采购岗",
  aliasRole: "",
  sourceFileSpaceId: "drive",
  status: "active",
  version: 3,
  linkedAt: "",
  retiredAt: null,
};
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", api.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function mount(node: ReactNode) {
  await act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>));
}
async function see(label: string) {
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain(label);
  });
}
function tap(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  );
  expect(button?.disabled).toBe(false);
  return act(async () => button?.click());
}
async function fill(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function Settings() {
  const [v, set] = useState(defaults);
  return (
    <>
      <LedgerSettings value={v} change={set} />
      <LedgerSnapshot value={policyInput(v)} />
    </>
  );
}
it("defaults to read only and displays only the checked folders in an approval snapshot", async () => {
  await mount(<Settings />);
  expect(host.querySelector('input[type="number"]')).toBeNull();
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[value="scoped_ledger_write"]')!.click(),
  );
  expect(host.querySelectorAll('input[type="checkbox"]:checked')).toHaveLength(2);
  await act(async () =>
    host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[4]!.click(),
  );
  expect(host.textContent).toContain("草稿区、台账区、凭证原件 · 单次上限 2,097,152 字节");
  expect(
    validSettings({ ...defaults, writeMode: "scoped_ledger_write", maxBytesPerWrite: 5242881 }),
  ).toBe(false);
});
it("maps a recent-identity challenge and submits the exact version", async () => {
  api.mockResolvedValue(Response.json({ error: "请先验证身份" }, { status: 403 }));
  const input = { action: "configure" as const, ...defaults, version: 9 };
  await expect(write("public-bots/post/ledger", input)).rejects.toMatchObject({
    status: 403,
    code: "IDENTITY_CONFIRMATION_REQUIRED",
  });
  expect(JSON.parse(String(api.mock.calls[0]?.[1].body))).toEqual(input);
});
it("does not offer configuration to the applicant, even with admin privileges", async () => {
  api.mockImplementation(async (path) =>
    Response.json(
      path.endsWith("workspaces")
        ? {
            ...ctx,
            admin: true,
            canDecideBot: true,
            requests: [{ kind: "bot", result_id: ctx.bot, applicant: "owner", state: "approved" }],
          }
        : { ...defaults, version: 2 },
    ),
  );
  await mount(<PublicLedger ctx={ctx} profile />);
  await see("仅只读问答");
  expect(host.querySelector("button")).toBeNull();
});
const draft = { entryId: id, fileName: "采购.md", content: btoa("<b>review</b>"), workId: null };
it("renders plain text, sends the receipt UUID twice and records only after one manual confirmation", async () => {
  api.mockImplementation(async (url, init) => {
    if (init.method === "POST")
      return Response.json({
        entryId: id,
        draftName: "采购.md",
        fileName: "contracts-purchase.csv",
      });
    return Response.json(url.endsWith("drafts") ? { drafts: [draft] } : draft);
  });
  const receipt = vi.fn();
  await mount(<Drafts ctx={ctx} canRecord receipt={receipt} />);
  await see("<b>review</b>");
  expect(host.querySelector("b")).toBeNull();
  for (const k of ["contractNo", "counterparty", "subject", "payment", "amount"])
    await fill(
      document.getElementById(id + k) as HTMLInputElement,
      k === "amount" ? "12.00" : "文本",
    );
  await tap("确认定稿并记入台账");
  await vi.waitFor(async () => {
    await act(flush);
    expect(receipt).toHaveBeenCalledTimes(1);
  });
  const [url, init] = api.mock.calls.find(([, i]) => i.method === "POST")!;
  expect(url).toBe("/api/v1/torchling/public-bots/post%2Fa/ledger");
  const key = new Headers(init.headers).get("Idempotency-Key");
  expect(key).toMatch(/^[a-f\d-]{36}$/);
  expect(JSON.parse(String(init.body))).toMatchObject({
    action: "finalize_draft",
    draftId: id,
    type: "purchase",
    amount: "12.00",
    idempotencyKey: key,
  });
});
it("uses the private space for contract review and blocks finalization until approved", async () => {
  let state = "open";
  api.mockImplementation(async (url) => {
    if (url.endsWith("/options"))
      return Response.json({
        space: { id: "private" },
        bots: [{ id: "lead", name: "负责" }],
        reviewers: [{ id: "peer", name: "同事" }],
      });
    if (url.endsWith("/contract-review")) return Response.json({ workId: "work", replayed: false });
    if (url.endsWith("/work/work"))
      return Response.json({ space: { id: "private" }, work: { id: "work", state } });
    return Response.json(url.endsWith("drafts") ? { drafts: [draft] } : draft);
  });
  await mount(<Drafts ctx={ctx} canRecord receipt={vi.fn()} />);
  await see("转任务验收");
  await tap("转任务验收");
  await see("验收同事");
  await tap("负责的私人 Bot");
  await tap("验收同事");
  await fill(host.querySelector("textarea")!, "核对合同");
  await tap("发起任务验收");
  await see("查看验收任务");
  const init = api.mock.calls.find(([p]) => p === "/api/torchling/work/contract-review")![1];
  expect(new Headers(init.headers).get("x-rakazo-space-id")).toBe("private");
  expect(JSON.parse(String(init.body))).toEqual({
    botId: ctx.bot,
    draftId: id,
    requestId: expect.any(String),
    leadBotId: "lead",
    reviewerId: "peer",
    criteria: "核对合同",
  });
  expect(host.textContent).not.toContain("确认定稿");
  state = "approved";
  await tap("刷新验收状态");
  await see("确认定稿并记入台账");
});

const folder = { name: "ledgers", folder: true, parent: null, id: "root", active: true };
const csvFile = {
  name: "daily-procurement-2026-12.csv",
  id: "csv",
  parent: "root",
  media: "text/csv",
  folder: false,
  size: 500,
  active: true,
};
function filesResponse(url: string) {
  if (url.endsWith("/catalog"))
    return Response.json({
      uid: "owner",
      spaces: [
        {
          kind: "public-bot",
          id: "drive",
          authority: false,
          owner_access: false,
          permission: "access",
        },
      ],
    });
  if (url.includes("/list?"))
    return Response.json({ rows: url.endsWith("&parent=root") ? [csvFile] : [folder] });
  return new Response(
    "date,merchant,amount,_entry_id,_recorded_at,_actor_user_id,_dm_turn_id,_bot_id,_row_status,_relates_to,_receipt_id,_source_note\n2026-12-12,美辰,32.05," +
      id +
      ",time,user,turn,post/a,pending,,,",
  );
}
it("keeps reversal and replacement atomic and confirms the replacement only", async () => {
  api.mockImplementation(async (url, init) =>
    init.method === "POST"
      ? Response.json(
          JSON.parse(String(init.body)).action === "correct"
            ? { reversal: { entryId: "reversal" }, replacement: { entryId: "next" } }
            : { receipts: [{ entryId: "yes" }] },
        )
      : filesResponse(url),
  );
  await mount(<Entries ctx={ctx} space="drive" receipt={vi.fn()} />);
  await see(csvFile.name);
  await tap(csvFile.name);
  await see("冲红更正");
  await tap("冲红更正");
  await fill(host.querySelector<HTMLInputElement>('input[aria-label="金额"]')!, "28.00");
  await tap("确认冲红并写入");
  await see("28.00");
  await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await tap("月底批量核定");
  await see("待核 0");
  const [correct, confirm] = api.mock.calls
    .filter(([, i]) => i.method === "POST")
    .map(([, i]) => JSON.parse(String(i.body)));
  expect(correct).toMatchObject({
    action: "correct",
    reversesEntryId: id,
    row: { amount: "-32.05" },
    replacement: { row: { amount: "28.00" } },
  });
  expect(correct.idempotencyKey).not.toBe(correct.replacement.idempotencyKey);
  expect(confirm).toEqual({
    action: "confirm",
    entries: [{ confirmsEntryId: "next", idempotencyKey: expect.any(String) }],
  });
});
it.each(["link", "replace", "unlink"])(
  "renders the two service states and posts versioned %s",
  async (action) => {
    const retired = { ...source, status: "source_retired", publicBotId: "old", version: 7 };
    api.mockImplementation(async (url, init) =>
      Response.json(
        init.method === "POST"
          ? { status: "active", version: 8 }
          : {
              items: url.endsWith("candidates")
                ? [{ publicBotId: "new", name: "新岗位", writeMode: "none" }]
                : [source, retired],
            },
      ),
    );
    await mount(<LinkedBots ctx={ctx} space="workspace" />);
    await see("公共服务窗 · 全员可用");
    expect(host.textContent).toContain("已卸任 · 历史台账只读保留");
    await tap(action === "replace" ? "替换为新" : action === "link" ? "引用在岗" : "解除引用");
    if (action !== "unlink") {
      await see("新岗位");
      await act(async () => host.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
    }
    await tap(action === "replace" ? "确认替换" : action === "link" ? "确认引用" : "确认解除");
    await see(
      action === "replace" ? "已替换公共" : action === "link" ? "已引用公共" : "已解除引用",
    );
    const [url, init] = api.mock.calls.find(([, i]) => i.method === "POST")!;
    expect(url).toBe("/api/v1/torchling/ai-orgs/org/linked-public-bots");
    expect(JSON.parse(String(init.body))).toEqual(
      action === "link"
        ? { action, publicBotId: "new" }
        : action === "replace"
          ? { action, publicBotId: "old", version: 7, replacementId: "new" }
          : { action, publicBotId: ctx.bot, version: 3 },
    );
  },
);
it("never exposes management to a non-owner", async () => {
  api.mockResolvedValue(Response.json({ error: "无权" }, { status: 403 }));
  await mount(<LinkedBots ctx={ctx} space="workspace" />);
  await vi.waitFor(async () => {
    await act(flush);
    expect(root.queryClient.isFetching()).toBe(0);
  });
  expect(host.querySelector("button")).toBeNull();
});
it("matches retired mounts by ID, reads CSV with GET and exposes no write action", async () => {
  api.mockImplementation(async (url) =>
    url.endsWith("action=list")
      ? Response.json({
          items: [
            { ...source, status: "source_retired" },
            { ...source, publicBotId: "hidden", sourceFileSpaceId: "denied" },
          ],
        })
      : filesResponse(url),
  );
  await mount(<MountedLedgers ctx={ctx} />);
  await see("只读台账（1）");
  await tap("只读台账");
  await see("美辰");
  expect(host.textContent).toContain("仅只读 · 不可修改或删除");
  expect(host.querySelector('input[type="file"]')).toBeNull();
  expect([...host.querySelectorAll("button")].map((b) => b.textContent).join()).not.toMatch(
    /上传|删除|新建|更正|核定/,
  );
  expect(api.mock.calls.every(([, i]) => i.method === "GET")).toBe(true);
  expect(api.mock.calls.at(-1)?.[0]).toBe("/api/v1/torchling/file-spaces/read?space=drive&id=csv");
});

it("allows independent approvers to configure the current version and refreshes the saved policy", async () => {
  let version = 4;
  api.mockImplementation(async (url, init) => {
    if (url.endsWith("/workspaces"))
      return Response.json({
        uid: ctx.uid,
        admin: true,
        canDecideBot: true,
        requests: [
          { kind: "bot", state: "approved", result_id: ctx.bot, applicant: "someone-else" },
        ],
      });
    if (init.method === "POST")
      return Response.json({ version: ++version, writeMode: "none", spaceId: id });
    if (url.endsWith("action=drafts")) return Response.json({ drafts: [] });
    if (url.endsWith("/catalog")) return Response.json({ uid: ctx.uid, spaces: [] });
    return Response.json({
      ...defaults,
      writeMode: version === 4 ? "scoped_ledger_write" : "none",
      version,
    });
  });
  await mount(<PublicLedger ctx={ctx} profile />);
  await see("当前版本 4");
  await act(async () => host.querySelector<HTMLInputElement>('input[value="none"]')!.click());
  await tap("保存岗位权限");
  await see("当前版本 5");
  expect(
    JSON.parse(String(api.mock.calls.find(([, init]) => init.method === "POST")?.[1].body)),
  ).toEqual({ action: "configure", version: 4, ...defaults });
  expect(host.textContent).not.toContain("冲红更正");
});
it("paginates escaped CSV without creating controls or markup from cells", async () => {
  const lines = Array.from({ length: 14 }, (_, i) => i + ",<img src=x>");
  await mount(<Preview text={["序号,内容", ...lines].join("\n")} csv />);
  expect(host.querySelectorAll("tbody tr")).toHaveLength(12);
  expect(host.querySelector("img")).toBeNull();
  await tap("下一页");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(host.textContent).toContain("13<img src=x>");
});
