// @vitest-environment jsdom
import type { Routine } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { BotRoutineCard } from "./BotRoutineCard";

function makeRoutine(overrides: Partial<Routine> = {}): Routine {
  return {
    id: "routine-1",
    botId: "bot-1",
    name: "每日早报汇总",
    prompt: "",
    crons: ["0 9 * * *"],
    timezone: "UTC",
    active: true,
    notify: true,
    inChat: false,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    emailSenders: null,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    watch: null,
    watchState: null,
    lastRunAt: null,
    nextRunAt: null,
    endsAt: null,
    createdAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

describe("BotRoutineCard", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderCard(
    routineList: Parameters<typeof BotRoutineCard>[0]["routineList"],
    editable = true,
  ) {
    await act(async () => {
      root.render(
        <QueryUserProvider value="u1">
          <SpaceRpcProvider spaceId="home">
            <BotRoutineCard
              botId="bot-1"
              editable={editable}
              allowRemoteRead={false}
              routineList={routineList}
            />
          </SpaceRpcProvider>
        </QueryUserProvider>,
      );
    });
    await act(flush);
  }

  it("keeps a single create entry in the empty state", async () => {
    const onCreate = vi.fn();
    await renderCard({ routines: [], loaded: true, onCreate });
    expect(host.textContent).toContain("暂无例行任务");
    expect(host.querySelector('[data-testid="workbench-routine-empty-create"]')).toBeNull();
    const create = host.querySelector<HTMLButtonElement>(
      '[data-testid="workbench-routine-create"]',
    )!;
    expect(create).toBeTruthy();
    expect(create.textContent).toContain("新建");
    await act(async () => {
      create.click();
      await flush();
    });
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("keeps the header create entry when routines already exist", async () => {
    const onCreate = vi.fn();
    await renderCard({ routines: [makeRoutine()], loaded: true, onCreate });
    expect(host.querySelector('[data-testid="workbench-routine-list"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="workbench-routine-empty-create"]')).toBeNull();
    expect(host.querySelector('[data-testid="workbench-routine-create"]')).toBeTruthy();
  });
});
