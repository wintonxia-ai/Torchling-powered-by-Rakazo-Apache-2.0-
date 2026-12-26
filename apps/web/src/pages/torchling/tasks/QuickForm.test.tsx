// @vitest-environment jsdom
import { act } from "react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { QuickForm } from "./QuickForm";

const fetchMock = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

async function flush() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function findButton(label: string) {
  return [...document.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label || button.getAttribute("aria-label") === label,
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("lets a member pick an assignee in the modal and degrades a non-executable candidate", async () => {
  fetchMock.mockImplementation(async (input) => {
    if (String(input).includes("/quick/options")) {
      return Response.json({
        people: [
          { id: "me", name: "丁" },
          { id: "yi", name: "乙" },
        ],
        bots: [{ id: "proj-bot", name: "项目助手", executable: false, kind: "project" }],
      });
    }
    return Response.json({ ok: true });
  });
  window.history.replaceState({}, "", "/w/tasks");
  await act(async () => {
    root.render(
      <QueryUserProvider value="me">
        <SpaceRpcProvider spaceId="qa-proj">
          <BrowserRouter>
            <QuickForm spaceId="qa-proj" candidate="proj-bot" close={vi.fn()} onCreated={vi.fn()} />
          </BrowserRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    );
  });
  await flush();
  const title = document.querySelector<HTMLInputElement>("#quick-title")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      title,
      "联调任务",
    );
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const responsible = document.querySelector<HTMLElement>("#quick-responsible")!;
  await act(async () => responsible.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((entry) =>
    entry.textContent?.includes("乙"),
  );
  await act(async () => option?.click());
  const due = document.querySelector<HTMLInputElement>("#quick-due")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      due,
      "2026-12-30T10:00",
    );
    due.dispatchEvent(new Event("input", { bubbles: true }));
    due.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
  const submit = findButton("创建任务") as HTMLButtonElement;
  expect(submit.disabled).toBe(false);
  expect(document.body.textContent).not.toContain("所选协助 Bot 无执行权限");
});
