// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { Directory } from "./directory";
import { workspaceRoute } from "./registry";
import { useSpaceSelection } from "./space-selection";

it("keeps explicit module and conversation choices independent across remounts, accounts and revocation", async () => {
  const el = document.createElement("div");
  const root = createRoot(el);
  const spaces = [
    { id: "private", kind: "private", name: "家" },
    ...["A", "B"].map((id) => ({ id, kind: "ai-organization", name: id })),
  ];
  const directory: Directory = {
    uid: "alice",
    admin: false,
    bots: [{ id: "assistant", name: "助手", isMain: true }],
    spaces,
    publicBots: [],
    people: [],
  };
  const denied: string[] = [];
  function Probe({ data }: { data: Directory }) {
    const { pathname, search } = useLocation();
    const params = new URLSearchParams(search);
    const state = useSpaceSelection(
      data.uid,
      data,
      workspaceRoute(pathname, params),
      pathname,
      params,
      denied,
    );
    return <output>{JSON.stringify(state)}</output>;
  }
  async function visit(path: string, data = directory) {
    await act(async () =>
      root.render(
        <MemoryRouter key={path + data.uid} initialEntries={[path]}>
          <Probe data={data} />
        </MemoryRouter>,
      ),
    );
    return JSON.parse(el.textContent ?? "{}");
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    for (const route of [
      "space/usage",
      "space/artifacts",
      "space/knowledge",
      "space/board",
      "tasks/list",
      "tasks/goals",
      "tasks/workflows",
      "capability/workflows",
    ]) {
      for (const [a, b] of [
        ["A", "B"],
        ["B", "A"],
      ]) {
        await visit(`/w/${route}?spaceId=${a}`);
        await visit(`/w/workbench?spaceId=${b}`);
        await visit(`/w/messages?spaceId=${b}`);
        expect((await visit("/w/tasks")).requested).toBe(a);
        expect((await visit("/w/workbench")).requested).toBe(b);
        expect((await visit(`/w/${route}`)).requested).toBe(a);
      }
    }
    await visit("/app/assistant");
    await visit("/w/tasks/goals?spaceId=A");
    expect(await visit("/w/workbench")).toMatchObject({
      rememberedBot: "assistant",
      requested: "private",
    });
    const publicState = await visit("/w/workbench?publicBot=pub-1", {
      ...directory,
      publicBots: [{ id: "pub-1", name: "公共助手" }],
    });
    expect(publicState.rememberedBot).toBeUndefined();
    expect(publicState.rememberedAssignment).toBeUndefined();
    expect(publicState.requested).toBeUndefined();
    expect(await visit("/w/workbench")).toMatchObject({
      rememberedBot: "assistant",
      requested: "private",
    });
    await visit("/w/workbench/supervision/active-id");
    await visit("/w/tasks/goals?spaceId=A");
    expect((await visit("/w/workbench")).rememberedAssignment).toBe("active-id");
    denied.push("active-id");
    await visit("/w/tasks");
    expect((await visit("/w/workbench")).rememberedAssignment).toBeUndefined();
    await visit("/w/workbench/supervision/active-id");
    expect(sessionStorage.getItem("torchling:workspace-selection:alice")).not.toContain(
      "active-id",
    );
    expect((await visit("/w/tasks")).requested).toBe("A");
    await visit("/w/workbench/supervision/resume-id");
    denied.push("resume-id");
    const lost = await visit("/w/workbench");
    expect(lost.assignmentUnavailable).toBe(true);
    expect(lost.rememberedAssignment).toBeUndefined();
    expect(sessionStorage.getItem("torchling:workspace-selection:alice")).not.toContain(
      "resume-id",
    );
    expect((await visit("/app/assistant")).rememberedAssignment).toBeUndefined();
    expect((await visit("/w/tasks", { ...directory, uid: "bob" })).requested).toBeUndefined();
    const revoked = { ...directory, spaces: spaces.filter((s) => s.id !== "A") };
    await visit("/w/messages", revoked);
    expect((await visit("/w/tasks", revoked)).requested).toBe("");
    expect(sessionStorage.getItem("torchling:workspace-selection:alice")).not.toContain('"A"');
    expect((await visit("/w/tasks/list?spaceId=B", revoked)).requested).toBe("B");
    expect((await visit("/w/space/usage", revoked)).requested).toBe("B");
  } finally {
    await act(async () => root.unmount());
    for (const uid of ["alice", "bob"])
      sessionStorage.removeItem(`torchling:workspace-selection:${uid}`);
    vi.unstubAllGlobals();
  }
});

it("writes, clears, and resumes a topic threadId from real workbench chat routes", async () => {
  const el = document.createElement("div");
  const root = createRoot(el);
  const directory: Directory = {
    uid: "alice",
    admin: false,
    bots: [{ id: "bot-1", name: "助手", isMain: true }],
    spaces: [{ id: "private", kind: "private", name: "家" }],
    publicBots: [],
    people: [],
  };
  function Probe({ data }: { data: Directory }) {
    const { pathname, search } = useLocation();
    const params = new URLSearchParams(search);
    const state = useSpaceSelection(
      data.uid,
      data,
      workspaceRoute(pathname, params),
      pathname,
      params,
      [],
    );
    return <output>{JSON.stringify(state)}</output>;
  }
  async function visit(path: string) {
    await act(async () =>
      root.render(
        <MemoryRouter key={path} initialEntries={[path]}>
          <Probe data={directory} />
        </MemoryRouter>,
      ),
    );
    return JSON.parse(sessionStorage.getItem("torchling:workspace-selection:alice") ?? "null");
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    expect((await visit("/app/bot-1/chats/topic-1")).conversation).toMatchObject({
      bot: "bot-1",
      threadId: "topic-1",
    });
    expect((await visit("/app/bot-1")).conversation?.threadId).toBeUndefined();
    await visit("/app/bot-1/chats/topic-1");
    const resumed = await visit("/w/workbench");
    expect(resumed.conversation).toMatchObject({ bot: "bot-1", threadId: "topic-1" });
    expect(JSON.parse(el.textContent ?? "{}").rememberedBot).toBe("bot-1");
  } finally {
    await act(async () => root.unmount());
    for (const uid of ["alice", "bob"])
      sessionStorage.removeItem(`torchling:workspace-selection:${uid}`);
    vi.unstubAllGlobals();
  }
});
