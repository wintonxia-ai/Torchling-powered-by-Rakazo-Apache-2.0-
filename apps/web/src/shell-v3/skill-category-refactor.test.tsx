// @vitest-environment jsdom

import { classifySkillDisplay, ORG_SKILL_PACKS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act, useEffect } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { BotSkillControlPanel } from "../pages/role-workbench/BotSkillControlPanel";
import { SkillSourceBadge } from "../pages/space/skill-card";
import { SkillCenter } from "./SkillCenter";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../pages/space/KnowledgeSection", () => ({
  AgentSkills: ({
    displayLane,
    displayTag,
    onStatusChange,
  }: {
    displayLane?: string;
    displayTag?: string;
    onStatusChange?: (state: { count: number; loading: boolean }) => void;
  }) => {
    const tagged: Record<string, string> = {
      reporting: "周报月报与向上汇报",
      "office-writing": "炬灵使用指南",
      research: "多源资料调研与证据核验",
      "role-restricted": "3D 参数化建模",
    };
    const label = displayTag
      ? (tagged[displayTag] ?? "")
      : displayLane === "enterprise"
        ? "企业托管规范"
        : displayLane === "official"
          ? "炬灵使用指南"
          : "个人笔记";
    const count = label ? 1 : 0;
    useEffect(() => {
      onStatusChange?.({ count, loading: false });
    }, [count, onStatusChange]);
    return label ? <p data-testid={`agent-skills-${displayLane ?? "all"}`}>{label}</p> : null;
  },
}));

const request = vi.fn<typeof fetch>();
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset();
  vi.stubGlobal("fetch", request);
  host = document.createElement("div");
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  vi.unstubAllGlobals();
});

it("switches the four skill-center tabs and keeps official counts above zero", async () => {
  request.mockImplementation(async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/v1/torchling/skill-center") && !url.includes("?")) {
      return Response.json({
        items: [
          {
            id: "SK-001",
            version: "1.0.0",
            name: "需求理解与澄清",
            description: "理解用户目标",
            category: "common",
            digest: "d1",
            slug: "requirement-clarification",
            state: "approved",
            active: true,
          },
          {
            id: "SK-901",
            version: "1.0.0",
            name: "软件开发与工程实现",
            description: "按工程规范实现",
            category: "software_development",
            digest: "d2",
            slug: "enterprise-implementation",
            state: "approved",
            active: true,
          },
        ],
      });
    }
    if (url.includes("/api/v1/torchling/personal-skills")) return Response.json({ items: [] });
    return Response.json([]);
  });

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/capability/skills"]}>
        <QueryUserProvider value="owner">
          <SkillCenter bots={[]} openChat={vi.fn()} />
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );

  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).not.toContain("需求理解与澄清");
    expect(host.textContent).toContain("主助手自带");
    expect(host.textContent).toContain("进化观察与独立评测");
    expect(host.textContent).toContain("不占 5 槽");
    expect(host.textContent).toContain("建立 AI 组织");
    expect(host.textContent).toContain("炬灵使用指南");
  });
  expect(host.textContent).not.toContain("软件开发与工程实现");
  expect(host.textContent).not.toMatch(/暂无官方技能|平台基础内置技能|官方与内置/);
  expect(host.textContent).not.toMatch(/(^|[^企自])内置/);
  const officialCount = Number(
    host.querySelector('[data-testid="skill-lane-count"]')?.textContent?.replace(/\D/g, "") ?? "0",
  );
  expect(officialCount).toBeGreaterThan(0);

  const enterpriseTab = [...host.querySelectorAll('[role="tab"]')].find(
    (tab) => tab.textContent === "企业技能",
  )!;
  await act(async () => (enterpriseTab as HTMLButtonElement).click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("软件开发与工程实现");
    expect(host.textContent).toContain("企业规范设计技能");
    expect(host.textContent).toContain("管理员专属");
    expect(host.textContent).toContain("组织技能");
    expect(host.textContent).toContain("多席任务交接与成果验收");
    expect(host.textContent).toContain("自由选配");
    expect(host.textContent).toContain("企业托管规范");
  });
  expect(host.textContent).not.toContain("需求理解与澄清");

  const writing = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "开发规范",
  );
  await act(async () => writing!.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("软件开发与工程实现");
    expect(host.textContent).not.toContain("企业规范设计技能");
  });
});

it("classifies hosted enterprise uploads and trained skills onto the unified badges", () => {
  expect(
    classifySkillDisplay({
      id: "org-upload-1",
      source: "user",
      organization: true,
      name: "企业上传的设计规范",
    }),
  ).toMatchObject({ lane: "enterprise", badge: "企业" });
  expect(classifySkillDisplay({ id: "mine", source: "user" })).toMatchObject({
    lane: "custom",
    badge: "自建",
  });
  expect(classifySkillDisplay({ id: "taught", sourceKind: "trained" })).toMatchObject({
    lane: "trained",
    badge: "自训练",
  });
});

it("groups the bot add-skill catalog by 官方 / 企业 / 自建 / 自训练", async () => {
  const hash = `04fde1472961${"a".repeat(52)}`;
  request.mockImplementation(async (_input, init) =>
    init?.method === "POST"
      ? Response.json(
          { code: "MOUNT_POLICY_DENIED", error: "限定岗位技能仅限企业管理员按岗位授权。" },
          { status: 403 },
        )
      : Response.json({
          items: [],
          catalog: [
            ...ORG_SKILL_PACKS.map((pack) => ({
              skill: pack.id,
              name: "禁止散挂",
              version: hash,
              sourceKind: "official",
            })),
            {
              skill: "builtin:office:plan-review",
              name: "旧审校入口",
              version: hash,
              sourceKind: "official",
            },
            {
              skill: "builtin:torchling:guide",
              name: "炬灵使用指南",
              version: hash,
              sourceKind: "official",
            },
            {
              skill: "builtin:torchling:engineering-standard",
              name: "软件工程开发标准",
              version: hash,
              sourceKind: "official",
            },
            { skill: "mine-notes", name: "我的纪要", version: hash, sourceKind: "custom" },
            { skill: "taught-notes", name: "示教纪要", version: hash, sourceKind: "trained" },
          ],
          revision: 1,
          affectedTasks: 0,
          projection: { active: [], suspended: [], governance: [], limit: 5, reason: "云端" },
        }),
  );
  document.body.append(host);
  await act(async () => root.render(<BotSkillControlPanel space="home" botId="bot-1" />));
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("添加技能候选目录");
  });
  expect(host.querySelector('[aria-label="官方技能"]')?.textContent).toContain("炬灵使用指南");
  expect(host.querySelector('[aria-label="企业技能"]')?.textContent).toContain("软件工程开发标准");
  expect(host.querySelector('[aria-label="自建技能"]')?.textContent).toContain("我的纪要");
  expect(host.querySelector('[aria-label="Bot 自训练"]')?.textContent).toContain("示教纪要");
  expect(host.textContent).not.toContain("官方内置");
  expect(host.textContent).not.toContain("企业官方");
  expect(host.textContent).not.toMatch(/禁止散挂|旧审校入口/);
  expect(host.textContent).toContain("私人空间共享");
  expect(host.textContent).toContain("激活占 1 槽");
  const explanation = "多 Bot 组织技能（9 项，随 AI 组织成套加载，不占 5 槽）";
  expect(host.textContent).toContain(explanation);
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "添加技能")!;
  await act(async () => button.click());
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"],[role="alertdialog"]')?.textContent).toContain(
      explanation,
    ),
  );
  expect(document.body.textContent).not.toMatch(/禁止散挂|旧审校入口/);
  const confirm = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "确认添加",
  )!;
  await act(async () => confirm.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "限定岗位技能仅限企业管理员按岗位授权。",
    );
  });
  host.remove();
});

it("keeps official and enterprise filter counts above zero when the SK catalog is empty", async () => {
  request.mockImplementation(async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/v1/torchling/skill-center")) return Response.json({ items: [] });
    if (url.includes("/api/v1/torchling/personal-skills")) return Response.json({ items: [] });
    return Response.json([]);
  });

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/capability/skills"]}>
        <QueryUserProvider value="owner">
          <SkillCenter bots={[]} openChat={vi.fn()} />
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );

  const laneCount = () =>
    Number(
      host.querySelector('[data-testid="skill-lane-count"]')?.textContent?.replace(/\D/g, "") ??
        "0",
    );
  const assertFilled = async (label: string) => {
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.textContent).toContain(label);
      expect(laneCount()).toBeGreaterThan(0);
      expect(host.querySelector('[data-testid="skill-lane-count"]')?.textContent?.trim()).not.toBe(
        "0 项",
      );
      expect(host.textContent).not.toContain("没有符合条件的官方技能");
      expect(host.textContent).not.toContain("暂无技能");
    });
  };

  await assertFilled("建立 AI 组织");
  for (const tag of ["汇报沟通", "办公写作", "调研分析"]) {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent === tag)!;
    await act(async () => button.click());
    await assertFilled(
      tag === "汇报沟通"
        ? "周报月报与向上汇报"
        : tag === "办公写作"
          ? "炬灵使用指南"
          : "多源资料调研与证据核验",
    );
  }

  const enterpriseTab = [...host.querySelectorAll('[role="tab"]')].find(
    (tab) => tab.textContent === "企业技能",
  )!;
  await act(async () => (enterpriseTab as HTMLButtonElement).click());
  const restricted = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "岗位受限",
  )!;
  await act(async () => restricted.click());
  await assertFilled("3D 参数化建模");
  const all = [...host.querySelectorAll("button")].find((item) => item.textContent === "全部")!;
  await act(async () => all.click());
  await assertFilled("企业规范设计技能");
});

it("renders both badges and the slot cost on personal and restricted skill cards", async () => {
  await act(async () =>
    root.render(
      <>
        <SkillSourceBadge source="user" />
        <SkillSourceBadge source="user" sourceKind="trained" />
        <SkillSourceBadge source="builtin" id="SK-701" />
      </>,
    ),
  );
  expect(host.textContent).toContain("自建私人空间共享激活占 1 槽");
  expect(host.textContent).toContain("自训练私人空间共享激活占 1 槽");
  expect(host.textContent).toContain("企业限定岗位激活占 1 槽");
});
