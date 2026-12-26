// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeSkillTraining } from "../components/integrations/native-skill-training";
import { OfficialSkills } from "../components/integrations/official-skills";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { RoleEditor } from "../pages/role-workbench/private-roles";
import { SkillCenter } from "./SkillCenter";

vi.mock("../pages/space/KnowledgeSection", () => ({ AgentSkills: () => null }));
vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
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

it("shows duties and distinguishes a draft choice from a confirmed appointment", async () => {
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <RoleEditor
          bot={{ id: "assistant", spaceId: "home" }}
          data={{
            kind: "private",
            revision: 1,
            roles: ["check"],
            options: [
              { id: "check", name: "校对员", duties: "核对数据" },
              { id: "draft", name: "撰稿人", duties: "起草通知" },
            ],
          }}
        />
      </QueryUserProvider>,
    ),
  );
  const labels = [...host.querySelectorAll("fieldset label")];
  expect(labels[0]?.textContent).toContain("核对数据");
  await act(async () => labels[1]!.querySelector("input")!.click());
  expect(labels[0]?.textContent).toContain("当前任职");
  expect(labels[1]?.textContent).not.toContain("当前任职");
  expect(request).not.toHaveBeenCalled();
});

it("keeps the training result, version and evaluation together in one row", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      selected: [],
      roles: [],
      canPractice: true,
      digest: "second",
      revision: 2,
      trials: [
        {
          id: "trial",
          state: "ready",
          version: "first",
          at: "2026-01-02",
          evaluation: "revise",
          input: "样本",
          expected: "摘要",
          output: "试写",
        },
      ],
    }),
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <NativeSkillTraining skill="training" dirty={false} />
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    const row = host.querySelector('table[aria-label="练习记录"] tbody tr');
    expect(row?.textContent).toContain("历史正文");
    expect(row?.textContent).toContain("需改进");
    expect(row?.querySelector("details")?.textContent).toContain("试写");
  });
});

it("opens official skills by default in Skill Center without a builtin fold", async () => {
  request.mockImplementation(async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/v1/torchling/skill-center")) return Response.json({ items: [] });
    return Response.json([]);
  });
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <SkillCenter bots={[]} openChat={vi.fn()} />
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("官方技能");
    expect(host.textContent).toContain("企业技能");
    expect(host.textContent).toContain("建立 AI 组织");
    expect(host.querySelector('[data-testid="skill-lane-count"]')?.textContent).toMatch(/[1-9]/);
  });
  expect(host.textContent).not.toContain("暂无官方技能");
  expect(host.textContent).not.toContain("平台基础内置技能");
  expect(host.textContent).not.toContain("官方与内置");
  const tabs = [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
  expect(tabs).toEqual(["官方技能", "企业技能", "自建技能", "Bot 自训练"]);
});

it("retries only the missing engineering guide and renders the returned document", async () => {
  request
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(Response.json({ error: "暂无工程方法" }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ title: "工程方法", content: "验证样例" }));
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <OfficialSkills />
      </QueryUserProvider>,
    ),
  );
  const guide = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "技能开发与进化",
  );
  await act(async () => guide!.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("暂无工程方法");
  });
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("验证样例");
  });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/torchling/skill-center",
    "/api/v1/torchling/skill-center?guide=1",
    "/api/v1/torchling/skill-center?guide=1",
  ]);
});

it("opens Bot 自训练 directly via ?tab=training and jumps there from 自建技能 guidance", async () => {
  let currentSearch = "";
  function SearchProbe() {
    currentSearch = useLocation().search;
    return null;
  }
  request.mockImplementation(async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/v1/torchling/personal-skills")) {
      return Response.json({ items: [] });
    }
    return Response.json({ items: [] });
  });

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/capability/skills?tab=training"]}>
        <SearchProbe />
        <QueryUserProvider value="owner">
          <SkillCenter bots={[]} openChat={vi.fn()} />
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    const trainingTab = [...host.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.textContent === "Bot 自训练",
    );
    expect(trainingTab?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).toContain("在对话中开发技能");
  });

  await act(async () => root.unmount());
  root = createQueryRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/capability/skills?tab=custom"]}>
        <SearchProbe />
        <QueryUserProvider value="owner">
          <SkillCenter bots={[]} openChat={vi.fn()} />
        </QueryUserProvider>
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    const customTab = [...host.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.textContent === "自建技能",
    );
    expect(customTab?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).toContain("教它做任务");
  });
  const jumpButton = [...host.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("去「Bot 自训练」管理与删除"),
  )!;
  expect(jumpButton).toBeTruthy();
  await act(async () => jumpButton.click());
  await vi.waitFor(async () => {
    await act(flush);
    const trainingTab = [...host.querySelectorAll('[role="tab"]')].find(
      (tab) => tab.textContent === "Bot 自训练",
    );
    expect(trainingTab?.getAttribute("aria-selected")).toBe("true");
    expect(currentSearch).toBe("?tab=training");
    expect(host.textContent).toContain("在对话中开发技能");
  });
});

it("renders friendly plain-text Chinese error on HTML 403/502 from /api/v1/torchling/personal-skills", async () => {
  request.mockResolvedValueOnce(
    new Response("<html><body>403 Forbidden<script>alert(1)</script></body></html>", {
      status: 403,
      headers: { "content-type": "text/html" },
    }),
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="owner">
        <NativeSkillTraining skill="skill-403" dirty={false} />
      </QueryUserProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain("服务暂时拒绝了该请求（HTTP 403），请稍后重试或联系管理员");
  });
  expect(host.textContent).not.toContain("Unexpected token");
  expect(host.querySelector("script")).toBeNull();
});
