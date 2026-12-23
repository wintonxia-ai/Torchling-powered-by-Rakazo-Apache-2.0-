// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { BotDetailShell } from "./BotDetailShell";
import { groupSkills } from "./BotSkillControlPanel";
import { CardFields } from "./instance-card";

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
it.each([false, true])(
  "keeps eight controls in two groups on deep links (readOnly=%s)",
  async (readOnly) => {
    const rename = vi.fn();
    await act(async () =>
      root.render(
        <BotDetailShell
          initial="card"
          name="协作助手"
          readOnly={readOnly}
          rename={rename}
          pending={false}
          portrait={null}
        >
          {(tab) =>
            tab === "card" && !readOnly ? (
              <CardFields name="协作助手" description="测试" pending={false} submit={vi.fn()} />
            ) : (
              tab
            )
          }
        </BotDetailShell>,
      ),
    );
    expect(host.querySelectorAll('dl[aria-label="Bot 状态"] dt')).toHaveLength(6);
    const nav = host.querySelector('nav[aria-label="岗位工作台导航"]')!;
    expect(nav.children).toHaveLength(2);
    const buttons = nav.querySelectorAll("button");
    expect(buttons).toHaveLength(8);
    expect(buttons[6]?.textContent).toBe("对外邮箱与简介");
    expect(buttons[6]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[7]?.textContent).toBe("电脑绑定");
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("footer,details")).toBeNull();
    expect(!!host.querySelector('button[aria-label="修改 Bot 名称"]')).toBe(!readOnly);
    await act(async () => buttons[7]?.click());
    expect(host.querySelector("section")?.textContent).toContain("computer");
    expect(rename).not.toHaveBeenCalled();
  },
);
it("only accepts a changed name on Enter and cancels Escape", async () => {
  const rename = vi.fn();
  await act(async () =>
    root.render(
      <BotDetailShell name="旧名" pending={false} portrait={null} rename={rename}>
        {(tab) => tab}
      </BotDetailShell>,
    ),
  );
  for (const key of ["Escape", "Enter"]) {
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="修改 Bot 名称"]')?.click(),
    );
    expect(host.querySelectorAll("input")).toHaveLength(1);
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        "  新名  ",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    expect(host.querySelector("input")).toBeNull();
  }
  expect(rename).toHaveBeenCalledExactlyOnceWith("新名");
});
it("excludes the governance router and paused skills and never enables a projected control", () => {
  const row = {
    skill: "skill-a",
    role: "任职",
    name: "日程",
    version: "v1",
    sourceKind: "official",
    kind: "direct",
    active: true,
    state: "enabled",
    canToggle: true,
  } as const;
  const router = { ...row, skill: "platform:gov:router" };
  const grouped = groupSkills([row, router], {
    active: [router, { skill: "notes", name: "纪要" }],
    suspended: [{ skill: row.skill, reason: "未授权" }],
    governance: [router],
    limit: 5,
  });
  expect(grouped.count).toBe(1);
  expect(grouped.governanceRows).toHaveLength(1);
  expect(grouped.rows).toHaveLength(2);
  expect(grouped.rows[0]).toMatchObject({ state: "suspended", active: false, reason: "未授权" });
  expect(grouped.rows[1]).toMatchObject({ canToggle: false, active: true });
  expect(groupSkills([{ ...row, state: "paused" }, router]).count).toBe(0);
});

it("counts only live governance documents and preserves resume for paused bindings", () => {
  const detail = { skill: "platform:gov:internal-workflow" };
  const held = { skill: "platform:gov:design-position-six", reason: "终端停用治理" };
  const paused = {
    skill: "direct",
    role: "单 Bot 挂载",
    name: "日程",
    version: "v1",
    sourceKind: "custom",
    kind: "direct",
    active: false,
    state: "paused",
    canToggle: true,
  } as const;
  const grouped = groupSkills([paused], {
    active: [{ skill: "task" }],
    suspended: [held, { skill: paused.skill, reason: "绑定已暂停或不可用" }],
    governance: [detail, { skill: "platform:gov:router" }],
    limit: 5,
  });
  expect(grouped.count).toBe(2);
  expect(grouped.governanceRows).toContainEqual(held);
  expect(grouped.rows[0]).toMatchObject({
    state: "paused",
    canToggle: true,
    active: false,
    reason: "绑定已暂停或不可用",
  });
});
