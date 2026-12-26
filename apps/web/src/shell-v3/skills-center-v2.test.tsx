// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { flush } from "@rakazo/core/test-async";
import { toast } from "@rakazo/ui-web";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { SkillCenter } from "./SkillCenter";
import { collectSkillCenterItems, filterSkillCenterItems } from "./skills/skill-center-model";

vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../pages/space/KnowledgeSection", () => ({
  AgentSkills: () => <p>新建技能表单</p>,
}));

const request = vi.fn<typeof fetch>();
let root: ReturnType<typeof createQueryRoot>;
let host: HTMLDivElement;
let narrow = false;
let installed = false;
let postFail = false;
const posts: { action?: string }[] = [];

function stubMedia() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: narrow && query.includes("max-width"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
}

beforeEach(() => {
  narrow = false;
  installed = false;
  postFail = false;
  posts.length = 0;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset();
  vi.stubGlobal("fetch", request);
  stubMedia();
  host = document.createElement("div");
  root = createQueryRoot(host);
  request.mockImplementation(async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (method === "POST" && url.includes("/api/v1/torchling/skill-center")) {
      const raw =
        typeof init?.body === "string"
          ? init.body
          : input instanceof Request
            ? await input.clone().text()
            : "{}";
      posts.push(JSON.parse(raw) as { action?: string });
      if (postFail) return Response.json({ error: "装配失败" }, { status: 500 });
      return Response.json({ ok: true });
    }
    if (url.includes("/api/v1/torchling/skill-center") && url.includes("id=")) {
      const id =
        new URL(url, "http://local").searchParams.get("id") ?? "platform:gov:create-ai-org";
      return Response.json({
        item: {
          id,
          name: id.includes("live-meeting") ? "现场会议纪要" : "建立 AI 组织",
          slug: id.includes("live-meeting") ? "live-meeting" : "create-ai-org",
          version: "1.0.0",
          description: "明确组织目标、初始纲领和成员分工。",
          category: "dynamic_organization",
          sourcePath: "skills/create-ai-org",
          digest: id.includes("live-meeting") ? "meet" : "d",
          cases: [
            {
              id: "c1",
              type: "demo",
              title: "示例",
              input: "请帮我起草一个三人协作组织",
              expected: ["方案"],
            },
          ],
          findings: [],
          files: { "SKILL.md": "# 建立 AI 组织" },
          manifest: {
            metadata: { source: "platform", maintainer: "torchling", status: "active", tags: [] },
            applicability: { organizations: [], roles: [], task_types: [] },
            activation: { mode: "optional", triggers: [], priority: "normal" },
            execution: { inputs: { required: ["组织目标"], optional: [] }, outputs: ["组织方案"] },
            dependencies: { skills: [], policies: [], references: [] },
            tool_requirements: { suggested: [], required: [] },
            quality: { completion_conditions: [] },
          },
        },
        history: [],
        loads: [],
        revision: 1,
        canReview: false,
        privateSpace: true,
        activeVersion: "1.0.0",
        installed,
      });
    }
    if (url.includes("/api/v1/torchling/skill-center")) {
      return Response.json({
        items: [
          {
            id: "platform:gov:org-creator",
            version: "1.0.0",
            name: "AI 组织起草",
            description: "在私人主 Bot 起草 AI 组织",
            category: "dynamic_organization",
            digest: "old",
            slug: "torchling-org-creator",
            state: "approved",
            active: true,
          },
          {
            id: "platform:gov:create-ai-org",
            version: "1.0.0",
            name: "建立 AI 组织",
            description: "明确组织目标、初始纲领和成员分工。",
            category: "dynamic_organization",
            digest: "new",
            slug: "create-ai-org",
            state: "approved",
            active: true,
          },
          {
            id: "torchling-bot-creator",
            version: "1.0.0",
            name: "创建新 Bot",
            description: "起草并配置新的 AI Bot",
            category: "dynamic_organization",
            digest: "bot-old",
            slug: "torchling-bot-creator",
            state: "approved",
            active: true,
          },
          {
            id: "torchling-skill-creator",
            version: "1.0.0",
            name: "技能编写与封装",
            description: "将操作步骤整理为可复用技能",
            category: "dynamic_organization",
            digest: "skill-old",
            slug: "torchling-skill-creator",
            state: "approved",
            active: true,
          },
          {
            id: "builtin:org:multi-seat-handoff-acceptance",
            version: "1.0.0",
            name: "多席任务交接与成果验收",
            description: "交付席提交证据，接收席核对交接，验收席复核成果。",
            category: "enterprise_workflow",
            digest: "org",
            slug: "multi-seat-handoff-acceptance",
            state: "approved",
            active: true,
            mountPolicy: "org_skill",
          },
          {
            id: "builtin:office:sculta-3d-parametric-cad",
            version: "1.0.0",
            name: "3D 参数化建模",
            description: "设备与场站草模",
            category: "software_development",
            digest: "cad",
            slug: "sculta-3d-parametric-cad",
            state: "approved",
            active: true,
            mountPolicy: "role_restricted",
          },
          {
            id: "builtin:office:live-meeting",
            version: "1.0.0",
            name: "现场会议纪要",
            description: "整理会议结论",
            category: "common",
            digest: "meet",
            slug: "live-meeting",
            state: "approved",
            active: true,
          },
        ],
      });
    }
    if (url.includes("/api/v1/torchling/personal-skills")) return Response.json({ items: [] });
    return Response.json([]);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  vi.unstubAllGlobals();
});

async function renderCenter() {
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
    expect(host.querySelector('[data-testid="skill-center-v2"]')).toBeTruthy();
    expect(host.textContent).toContain("建立 AI 组织");
  });
}

it("renders a full-width two-column workbench without catalog slugs", async () => {
  await renderCenter();
  expect(host.querySelector('[data-testid="skill-center-split"]')).toBeTruthy();
  expect(host.querySelector('[data-testid="skill-center-master"]')).toBeTruthy();
  expect(host.querySelector('[data-testid="skill-center-detail"]')).toBeTruthy();
  expect(host.querySelector('[data-testid="skill-center-list"]')?.textContent).not.toContain(
    "platform:gov:create-ai-org",
  );
  expect(host.querySelector('[data-testid="skill-center-inspector"]')?.textContent).toContain(
    "输入",
  );
  expect(host.textContent).toContain("交付物");
  expect(host.querySelector("details")?.textContent).toContain("展开技术标识与技能指令底稿");
});

it("hides the three duplicated official skills and keeps one canonical card", async () => {
  await renderCenter();
  const list = host.querySelector('[data-testid="skill-center-list"]')?.textContent ?? "";
  expect(list).toContain("建立 AI 组织");
  expect(list).not.toContain("AI 组织起草");
  expect(list).toContain("建立与编入 Bot");
  expect(list).not.toContain("创建新 Bot");
  expect(list).toContain("技能编写与换版迭代");
  expect(list).not.toContain("技能编写与封装");
  expect(list).not.toContain("多席任务交接与成果验收");
});

it("keeps only the new office IDs under official free selection even with stale agent data", () => {
  const names = [
    ["sales-visit-review", "客户拜访与销售跟进复盘"],
    ["resume-screen-interview", "招聘简历快筛与实操面试题生成"],
    ["ppt-publication-deck", "演示文稿与出版物级汇报页"],
  ] as const;
  const agents = names.flatMap(([slug, name]) => {
    const item = { name, description: name, source: "builtin" as const, readOnly: true };
    const old = slug === "ppt-publication-deck" ? "ppt-outline-deck" : slug;
    return [
      { ...item, id: "builtin:org:" + old },
      { ...item, id: "builtin:office:" + slug },
    ];
  });
  const items = collectSkillCenterItems({ agents });
  expect(
    items.some(({ id }) => agents.some((a) => a.id === id && id.startsWith("builtin:org:"))),
  ).toBe(false);
  expect(filterSkillCenterItems(items, "official", "free_select", "").map((x) => x.id)).toEqual(
    names.map(([slug]) => "builtin:office:" + slug),
  );
});

it("finds the publication deck skill when searching PPT", () => {
  const items = collectSkillCenterItems({
    agents: [
      {
        id: "builtin:office:ppt-publication-deck",
        name: "演示文稿与出版物级汇报页",
        description: "编排汇报页，标明证据出处，配可编辑图表与逐页讲稿",
        source: "builtin",
        readOnly: true,
      },
    ],
  });
  expect(filterSkillCenterItems(items, "all", "all", "PPT").map((item) => item.id)).toEqual([
    "builtin:office:ppt-publication-deck",
  ]);
});

it("moves the selected skill with arrow keys and swaps the inspector in place", async () => {
  await renderCenter();
  const first = host.querySelector('[data-testid="skill-center-inspector"] h2')?.textContent;
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await act(flush);
  const second = host.querySelector('[data-testid="skill-center-inspector"] h2')?.textContent;
  expect(second).toBeTruthy();
  expect(second).not.toBe(first);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});

it("hides row summaries in compact density", async () => {
  await renderCenter();
  expect(host.querySelector('[data-testid="skill-center-list"] .line-clamp-1')).toBeTruthy();
  const compact = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "极简行",
  )!;
  await act(async () => compact.click());
  expect(host.querySelector('[data-testid="skill-center-list"] .line-clamp-1')).toBeNull();
});

it("opens a full-screen detail on a 390-wide viewport and returns to the list", async () => {
  narrow = true;
  stubMedia();
  await renderCenter();
  expect(host.querySelector('[data-testid="skill-center-master"]')).toBeTruthy();
  expect(host.querySelector('[data-testid="skill-center-detail"]')).toBeNull();
  const row = host.querySelector<HTMLButtonElement>('[data-testid="skill-center-list"] button')!;
  await act(async () => row.click());
  expect(host.querySelector('[data-testid="skill-center-detail"]')).toBeTruthy();
  expect(host.querySelector('[data-testid="skill-center-master"]')).toBeNull();
  const back = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "返回列表",
  )!;
  await act(async () => back.click());
  expect(host.querySelector('[data-testid="skill-center-master"]')).toBeTruthy();
});

it("maps the primary action to the governance tier", async () => {
  await renderCenter();
  const inspector = () => host.querySelector('[data-testid="skill-center-inspector"]')!;
  const canonical = [...host.querySelectorAll('[data-testid="skill-center-list"] button')].find(
    (button) => button.textContent?.includes("建立 AI 组织"),
  )!;
  await act(async () => (canonical as HTMLButtonElement).click());
  await act(flush);
  expect(inspector().textContent).toContain("去主助手直接体验");

  const org = [...host.querySelectorAll('[data-testid="skill-center-list"] button')].find(
    (button) => button.textContent?.includes("招投标文件拆解与防废标核查"),
  )!;
  await act(async () => (org as HTMLButtonElement).click());
  await act(flush);
  expect(inspector().textContent).toContain("给 AI 组织成套启用");
  expect(inspector().textContent).toContain("多岗协作分工图");

  const role = [...host.querySelectorAll('[data-testid="skill-center-list"] button')].find(
    (button) => button.textContent?.includes("3D 参数化建模"),
  )!;
  await act(async () => (role as HTMLButtonElement).click());
  await act(flush);
  expect(inspector().textContent).toContain("申请开通岗位权限");

  const free = [...host.querySelectorAll('[data-testid="skill-center-list"] button')].find(
    (button) => button.textContent?.includes("现场会议纪要"),
  )!;
  await act(async () => (free as HTMLButtonElement).click());
  await act(flush);
  expect(inspector().textContent).toContain("装给我的助手");
});

it("keeps Chromium on 6px webkit scrollbars behind the standard-property guard", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../styles.css"), "utf8");
  expect(css).toContain("@supports not selector(::-webkit-scrollbar)");
  expect(
    css.includes("::-webkit-scrollbar-button { display: none") ||
      /::-webkit-scrollbar-button\s*\{\s*display:\s*none/.test(css),
  ).toBe(true);
  expect(css).toContain("6px");
  const unguarded = css.replace(/@supports not selector\(::-webkit-scrollbar\) \{[\s\S]*?\n\}/, "");
  expect(unguarded).not.toMatch(/scrollbar-width:\s*thin/);
});

it("keeps the installed primary label aligned with the removed action and toasts failures", async () => {
  installed = true;
  const error = vi.spyOn(toast, "error").mockImplementation(() => "");
  await renderCenter();
  const free = [...host.querySelectorAll('[data-testid="skill-center-list"] button')].find(
    (button) => button.textContent?.includes("现场会议纪要"),
  )!;
  await act(async () => (free as HTMLButtonElement).click());
  await vi.waitFor(() => {
    expect(host.querySelector('[data-testid="skill-center-inspector"]')?.textContent).toContain(
      "从私人工作台移除",
    );
  });
  const primary = [
    ...host.querySelectorAll<HTMLButtonElement>('[data-testid="skill-center-inspector"] button'),
  ].find((button) => button.textContent === "从私人工作台移除")!;
  await act(async () => primary.click());
  await vi.waitFor(() => {
    expect(posts).toEqual([expect.objectContaining({ action: "removed" })]);
  });
  postFail = true;
  await act(async () => primary.click());
  await vi.waitFor(() => {
    expect(error).toHaveBeenCalled();
  });
  error.mockRestore();
});
