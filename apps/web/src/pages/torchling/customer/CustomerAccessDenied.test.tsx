// @vitest-environment jsdom

import { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { CustomerAccessDenied } from "./CustomerAccessDenied";
import type { DenyReason } from "./types";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function show(reason: DenyReason, onBack?: () => void) {
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <CustomerAccessDenied reason={reason} onBack={onBack} />
      </QueryUserProvider>,
    ),
  );
}

function button(name: string) {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent === name,
  );
  if (!found) throw new Error(`Missing ${name}: ${document.body.textContent}`);
  return found;
}

it("renders the dual-line denial copy", async () => {
  await show("line1");
  expect(host.textContent).toContain("无法打开双线内容");
  expect(host.textContent).toContain(
    "客户通道不能进入内部管理员调试或双线回放。请返回项目助手会话。",
  );
  expect(host.textContent).toContain("双线仅限内部授权角色");
});

it("renders the takeover denial copy", async () => {
  await show("takeover");
  expect(host.textContent).toContain("无法进入人工接管");
  expect(host.textContent).toContain("客户通道不能进入内部人工接管。请返回项目助手会话。");
  expect(host.textContent).toContain("接管仅限内部授权角色");
});

it("renders the previous-day denial copy", async () => {
  await show("day");
  expect(host.textContent).toContain("上日内容不可回放");
  expect(host.textContent).toContain(
    "按北京时间 Asia/Shanghai，当日 00:00 起不可重放、恢复或导出上日客户内容。",
  );
  expect(host.textContent).toContain("日界已过");
});

it("renders the replay denial copy", async () => {
  await show("replay");
  expect(host.textContent).toContain("无法查看回放");
  expect(host.textContent).toContain("客户通道不能打开内部回放列表。请返回项目助手会话。");
  expect(host.textContent).toContain("回放仅限内部授权角色");
});

it("returns to the customer session when the back button fires", async () => {
  const onBack = vi.fn();
  await show("replay", onBack);
  expect(button("返回客户会话").disabled).toBe(false);
  await act(async () => button("返回客户会话").click());
  expect(onBack).toHaveBeenCalledTimes(1);
});
