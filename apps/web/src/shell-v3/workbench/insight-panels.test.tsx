// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ContextPanel } from "./insight-panels";
import { sessionFiles } from "./loaded-messages";

vi.mock("../../pages/torchling/ConversationPanel", () => ({ Timestamp: () => null }));
vi.mock("./use-insight", () => ({
  useInsight: (focus: { bot: string }) => ({
    data: {
      spaceId: "home",
      data: {
        conversationId: "t",
        archivedMessageIds: ["old"],
        persona: "工作定位".repeat(62) + "跟踪任务状态",
        roles: [
          {
            name: "项目协调",
            fields: ["协调", "跟踪", "授权范围", "复核", "检索", "补充".repeat(190) + "最后一栏"],
          },
        ],
        rules: [{ source: "企业规范", version: "第 3 版" }],
        active: [],
        archive: [],
        excluded: 0,
        goals: [],
        tasks: [],
        nodes: [],
        audit: {
          source: "prepared",
          dynamicSkills: focus.bot === "equipped" ? 2 : focus.bot === "restricted" ? null : 0,
          constraints: 0,
          history: 8,
          memory: 0,
          system: 3,
        },
        rolling: { covered: ["one"], chars: 38, digest: "dbe0270a503b" },
        name: "主助手",
        boundary: {
          generation: 1,
          startSeq: 1,
          nextMessageSeq: 4,
          previous: [{ id: "old-1", prompt: "旧提问", answer: "旧回复" }],
        },
        topics: ["compressed", "active", "manual"].map((state, index) => ({
          id: state,
          state,
          count: 2,
          revision: 0,
          at: "2026-12-15T00:00:00Z",
          title: ["项目预算复核", "里程碑确认", "交付清单"][index],
          summary:
            focus.bot === "table"
              ? "| 事项 | 进展 |\n| --- | --- |\n| 设计 | 已完成 |\n| 验收 | 复核中 |\n| 发布 | 待安排 |"
              : "请复核交接清单",
          points: ["保留问答原文"],
          digest: state === "compressed" ? "dbe0270a503b" : undefined,
        })),
      },
    },
  }),
}));

it("filters the archived source before deduplication and the last-three limit only in the matching thread", () => {
  const client = new QueryClient();
  const file = (artifactId: string, name: string, kind = "file") => ({ kind, artifactId, name });
  const messages = [
    {
      id: "live",
      blocks: [
        file("a", "早期"),
        file("b", "项目图", "image"),
        file("c", "同名.txt"),
        file("d", "合同"),
      ],
    },
    { id: "old", blocks: [file("d", "旧版"), file("e", "同名.txt"), file("f", "旧图", "image")] },
  ] as unknown as Parameters<typeof sessionFiles>[0];
  const render = (thread: string, spaceId: string) =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ContextPanel
          focus={{ uid: "u", bot: "bot", thread }}
          files={{
            spaceId,
            render: (archived) =>
              sessionFiles(messages, archived)
                .map((f) => f.artifactId + f.name)
                .join("|"),
          }}
        />
      </QueryClientProvider>,
    );
  const html = render("t", "home");
  expect(html).toContain("b项目图|c同名.txt|d合同");
  expect(html).not.toMatch(/早期|旧版|e同名|旧图/u);
  expect(render("other", "home")).not.toContain("项目图");
  expect(render("t", "elsewhere")).not.toContain("项目图");
  client.clear();
});

it("keeps readable topic headings and rolling counts without surfacing the digest even inside details", () => {
  const client = new QueryClient();
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ContextPanel focus={{ uid: "u", bot: "bot" }} />
    </QueryClientProvider>,
  );
  expect(
    Array.from(host.querySelectorAll("article summary strong"), (node) => node.textContent),
  ).toEqual(["项目预算复核", "里程碑确认", "交付清单"]);
  expect(host.textContent).toContain("已归纳 1 个主题，共 38 字");
  expect(host.textContent).toContain("默认已压缩");
  expect(host.textContent).toContain("活跃上下文");
  expect(host.textContent).toContain("保留问答原文");
  expect(host.textContent).not.toMatch(/[0-9a-f]{12}/iu);
  client.clear();
});

it("renders the V2.2.2 six fields and separates governance from the next turn", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ContextPanel focus={{ uid: "u", bot: "bot" }} />
    </QueryClientProvider>,
  );
  for (const part of [
    "Bot 基础身份",
    "跟踪任务状态",
    "当前激活岗位",
    "必备技能索引",
    "最后一栏",
    "性格走后台调度控制",
    "治理依据",
    "日常对话不全文注入",
    "在途任务约束 0 条",
    "历史对话 8 条",
    "工具按需加载",
  ])
    expect(html).toContain(part);
  expect(html).not.toMatch(/人设版本|规范 1/u);
  client.clear();
});

it.each([
  ["bot", "0"],
  ["equipped", "2"],
  ["restricted", "未取得"],
])(
  "preserves all eight V2.2.2 layers and the authorized dynamic skill count for %s",
  (bot, count) => {
    const client = new QueryClient();
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ContextPanel focus={{ uid: "u", bot }} />
      </QueryClientProvider>,
    );
    const layers = Array.from(
      host.querySelectorAll('ol[aria-label="下轮预组装八层上下文"] > li'),
      (node) => node.textContent,
    );
    expect(layers).toHaveLength(8);
    [
      "平台规则",
      "基础身份",
      "激活岗位",
      "任务约束",
      "动态技能",
      "有效记忆",
      "历史对话",
      "最新输入",
    ].forEach((label, i) => {
      expect(layers[i]).toContain(label);
    });
    expect(layers[4]).toBe("动态技能 " + count + "（按需 skill_read）");
    expect(layers.join(" ")).not.toContain("工具按需加载");
    client.clear();
  },
);

it("shows only two preview rows and opens the full topic table outside the disclosure", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  const client = new QueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <ContextPanel focus={{ uid: "u", bot: "table" }} />
        </QueryClientProvider>,
      ),
    );
    const article = host.querySelector("article")!;
    expect(article.textContent).toContain("事项 · 进展");
    expect(article.textContent).toContain("验收 · 复核中");
    expect(article.textContent).not.toContain("发布");
    expect(article.querySelector(".rk-table-scroll")).toBeNull();
    const expand = article.querySelector<HTMLButtonElement>(".rk-table-preview button")!;
    expect(expand.textContent).toBe("展开表格");
    expect(expand.closest("summary")).toBeNull();
    await act(async () => expand.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("待安排");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  }
});

it("shows stored topic boundaries as read-only and never renders the old single-thread buttons", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ContextPanel focus={{ uid: "u", bot: "bot", thread: "t" }} />
    </QueryClientProvider>,
  );
  expect(html).toContain("旧提问");
  expect(html).not.toContain("开新话题");
  expect(html).not.toContain("一键清空");
  expect(html).not.toContain("回看旧话题");
  client.clear();
});
