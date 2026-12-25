// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { findBotTemplate } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  restoreInstructions: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
}));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = { bots: api };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});
const appLocale = vi.hoisted(() => ({ current: "en" }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    i18n: { locale: appLocale.current },
    t: (parts: TemplateStringsArray) => parts.join(""),
  }),
}));

import { useSpaceQueries } from "../../../lib/query/query";
import { InstructionSettings } from "./instruction-settings";

const detail = {
  id: "fixture",
  instructions: "Current",
  instructionHistory: [
    {
      id: "version",
      instructions: "Earlier",
      createdAt: "2026-10-01T00:00:00Z",
      reason: "Manual edit",
    },
  ],
} as Bot;

const { instructionHistory: _history, ...bot } = detail;

/** Another screen that lists the space's bots. */
function Roster() {
  useQuery(useSpaceQueries().bots.list.queryOptions());
  return null;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  appLocale.current = "en";
  for (const call of Object.values(api)) call.mockReset();
  api.list.mockResolvedValue([bot]);
  api.get.mockResolvedValue(detail);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Roster />
        <InstructionSettings bot={bot} />
      </QueryClientProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const field = () => host.querySelector("textarea")!;
async function edit(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      field(),
      value,
    );
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const leave = () =>
  act(async () => field().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));

it("loads history through the single-bot read and restores with the current baseline", async () => {
  expect(api.get).toHaveBeenCalledExactlyOnceWith({ botId: bot.id }, expect.anything());
  api.restoreInstructions.mockResolvedValue({ ...detail, instructions: "Earlier" });
  expect(document.body.textContent).not.toContain("Manual edit");
  const trigger = await vi.waitFor(() => {
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Instruction history"]');
    expect(button).not.toBeNull();
    return button!;
  });
  await act(async () => trigger.click());
  const version = [...document.body.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Manual edit"),
  )!;
  await act(async () => version.click());
  expect(document.body.querySelector("pre")?.textContent).toBe("Earlier");
  await act(async () =>
    [...document.body.querySelectorAll("button")]
      .find((button) => button.textContent === "Restore")!
      .click(),
  );
  expect(api.restoreInstructions).toHaveBeenCalledWith({
    botId: "fixture",
    versionId: "version",
    expectedInstructions: "Current",
  });
  expect(host.querySelector("textarea")?.value).toBe("Earlier");
});

it("compares the affected passage before blur and confirms the server save in the profile", async () => {
  const original = "Shared heading\nOld responsibility\nSame ending";
  const revised = "Shared heading\nNew responsibility\nSame ending";
  const fixture = { ...bot, instructions: original };
  api.get.mockResolvedValue({ ...detail, instructions: original });
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <InstructionSettings key="profile" bot={fixture} profile />
      </QueryClientProvider>,
    ),
  );
  const saving = deferred<Bot>();
  api.update.mockReturnValue(saving.promise);
  await edit(revised);
  const diff = host.querySelector('[aria-label="文字改动对照"]')!;
  expect(diff.textContent).toContain("Old responsibility");
  expect(diff.textContent).toContain("New responsibility");
  expect(diff.textContent).not.toContain("Same ending");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("有未保存的修改");
  expect(api.update).not.toHaveBeenCalled();
  await leave();
  expect(host.querySelector('[role="status"]')?.textContent).toBe("正在读取或保存…");
  await act(async () => saving.resolve({ ...fixture, instructions: revised } as Bot));
  await vi.waitFor(() =>
    expect(host.querySelector('[role="status"]')?.textContent).toBe("长期指令已保存"),
  );
});

it("names the history dialog after its trigger", async () => {
  const trigger = await vi.waitFor(() => {
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Instruction history"]');
    expect(button).not.toBeNull();
    return button!;
  });
  await act(async () => trigger.click());
  const dialog = document.body.querySelector('[role="dialog"]')!;
  expect(dialog.getAttribute("aria-label")).toBe("Instruction history");
});

it("W3B2-JIA-02: renders the save hint in independent vertical flex flow below the textarea without sticky or overlay overlap", async () => {
  const longInstructions = Array.from({ length: 24 }, (_, i) => `第 ${i + 1} 条长期指令内容`).join(
    "\n",
  );
  const fixture = { ...bot, instructions: longInstructions };
  api.get.mockResolvedValue({ ...detail, instructions: longInstructions });
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <InstructionSettings key="profile-layout" bot={fixture} profile />
      </QueryClientProvider>,
    ),
  );
  const textarea = host.querySelector("textarea")!;
  const hint = host.querySelector<HTMLParagraphElement>('[data-testid="instruction-save-hint"]')!;
  expect(hint).toBeTruthy();
  expect(hint.textContent).toBe("离开输入框时保存到此 Bot。");
  // Wrapper must be a vertical flex column so hint sits strictly after the textarea in normal flow.
  const wrapper = textarea.parentElement!;
  expect(wrapper.className).toContain("flex-col");
  expect(textarea.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(textarea.className).toContain("overflow-y-auto");
  // Hint must NEVER use sticky/absolute/fixed/negative margin that could overlap textarea content.
  expect(hint.className).not.toMatch(/\b(?:sticky|absolute|fixed)\b/);
  expect(hint.className).not.toMatch(/(?:^|\s)-m[tbxy]?-/);
});

it("dates the history in the app language, not the system one", async () => {
  appLocale.current = "fr";
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <InstructionSettings bot={{ ...bot }} />
      </QueryClientProvider>,
    ),
  );
  const trigger = await vi.waitFor(() => {
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Instruction history"]');
    expect(button).not.toBeNull();
    return button!;
  });
  await act(async () => trigger.click());
  const created = new Date("2026-10-01T00:00:00Z");
  expect(document.body.textContent).toContain(created.toLocaleString("fr"));
  expect(created.toLocaleString("fr")).not.toBe(created.toLocaleString("en"));
});

it("holds the field while an edit saves, then reads the bots again", async () => {
  const saving = deferred<Bot>();
  api.update.mockReturnValue(saving.promise);
  await edit("Edited");
  await leave();
  expect(api.update.mock.calls).toEqual([
    [{ botId: "fixture", instructions: "Edited", expectedInstructions: "Current" }],
  ]);
  expect(field().disabled).toBe(true);

  await act(async () => saving.resolve({ ...bot, instructions: "Edited" }));
  await vi.waitFor(() => expect(field().disabled).toBe(false));
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(field().value).toBe("Edited");
});

it("says why an edit was not saved, keeps it and offers the field again", async () => {
  api.update.mockRejectedValue(new TypeError("Failed to fetch"));
  await edit("Edited");
  await leave();
  await vi.waitFor(() => expect(host.textContent).toContain("Could not reach the server"));
  expect(field().disabled).toBe(false);
  expect(field().value).toBe("Edited");
  expect(api.list).toHaveBeenCalledTimes(1);
});

it("blanks unmodified legacy BOT-001 template in profile mode, shows plain-Chinese placeholder, and saves first preference with empty expectedInstructions", async () => {
  const legacy = findBotTemplate("BOT-001")!.instructions;
  const legacyBot = { ...bot, instructions: legacy };
  api.get.mockResolvedValue({ ...detail, instructions: legacy, instructionHistory: [] });
  const onSaved = vi.fn();
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <InstructionSettings key="legacy-profile" bot={legacyBot} profile onSaved={onSaved} />
      </QueryClientProvider>,
    ),
  );

  const label = host.querySelector("label")!;
  expect(label.textContent).toBe("我对它的专属要求与沟通偏好（选填）");
  expect(field().value).toBe("");
  expect(field().placeholder).toContain("汇报先说结论再说原因");
  expect(host.querySelector('[data-testid="instruction-save-hint"]')?.textContent).toBe(
    "离开输入框时保存到此 Bot。",
  );

  // Blurring without typing must not trigger a write.
  await leave();
  expect(api.update).not.toHaveBeenCalled();

  const updated = { ...legacyBot, instructions: "汇报先说结论再说原因" } as Bot;
  api.update.mockResolvedValue(updated);
  await edit("汇报先说结论再说原因");
  await leave();
  expect(api.update).toHaveBeenCalledExactlyOnceWith({
    botId: "fixture",
    instructions: "汇报先说结论再说原因",
    expectedInstructions: "",
  });
  await vi.waitFor(() =>
    expect(host.querySelector('[data-testid="instruction-save-hint"]')?.textContent).toBe(
      "长期指令已保存",
    ),
  );
  expect(onSaved).toHaveBeenCalledWith(updated);
});
