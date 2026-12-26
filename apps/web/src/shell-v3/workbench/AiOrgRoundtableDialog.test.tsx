// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import {
  AiOrgRoundtableHost,
  closeAiOrgRoundtable,
  openAiOrgRoundtable,
} from "./AiOrgRoundtableDialog";

vi.mock("../KeepAliveHost", () => ({ useKeepAliveActive: () => true }));
vi.mock("../../pages/torchling/meetings/AiMeetingRoom", () => ({
  AiMeetingRoom: ({ back }: { back: () => void }) => (
    <div>
      <p>会议室已打开</p>
      <button type="button" onClick={back}>
        返回圆桌列表
      </button>
    </div>
  ),
}));

const seats = [
  { id: "lead", name: "进化官", kind: "bot" },
  { id: "review", name: "进化评测官", kind: "bot" },
];
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const request = vi.fn();

function Location() {
  return <output>{useLocation().pathname + useLocation().search}</output>;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  request.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url);
    const space = new Headers(init?.headers).get("x-rakazo-space-id");
    if (path.startsWith("/api/v1/torchling/ai-meetings?"))
      return Response.json({ ok: true, items: [], nextCursor: null, counts: {} });
    if (path.endsWith("/preflight"))
      return Response.json({
        ok: true,
        rate: { version: "cny-720-v1" },
        similarDecisions: [],
        suggestedParticipants: seats,
        eligibleOwners: [{ id: "u", name: "我" }],
        warnings: [],
      });
    if (path === "/api/v1/torchling/ai-meetings" && init?.method === "POST")
      return Response.json({
        ok: true,
        meeting: { meeting_id: "m1", version: 1, space_id: space, title: "排期" },
      });
    if (path.endsWith("/start")) return Response.json({ ok: true, meeting: { meeting_id: "m1" } });
    if (path.endsWith("/m1"))
      return Response.json({
        ok: true,
        meeting: {
          meeting_id: "m1",
          title: "排期",
          status: "running",
          template_kind: "expert_panel",
          current_round: 1,
          unsealed_round: 0,
          max_rounds: 2,
          host_user_id: "u",
          decision_owner_user_id: "u",
        },
        participants: [],
        entries: [],
        decisions: [],
        evidenceSummary: [],
      });
    throw Error(`Unexpected ${path}`);
  });
  vi.stubGlobal("fetch", request);
});

afterEach(async () => {
  closeAiOrgRoundtable();
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(path = "/w/workbench", uid = "u", hosts = 1, showFirst = true) {
  await act(async () =>
    root.render(
      <QueryUserProvider value={uid}>
        <MemoryRouter initialEntries={[path]}>
          <Location />
          {hosts > 1 && showFirst ? <AiOrgRoundtableHost /> : null}
          <AiOrgRoundtableHost />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
}

function typeTopic(value: string) {
  const field = document.querySelector<HTMLInputElement>('[aria-label="讨论议题"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

it("starts a two-seat roundtable in place and keeps the workbench route", async () => {
  await mount("/w/workbench?spaceId=home");
  await act(async () => {
    openAiOrgRoundtable({
      uid: "u",
      teamId: "team-b",
      spaceId: "org-b",
      name: "乙组",
    });
  });
  await vi.waitFor(() => expect(document.body.textContent).toContain("讨论议题"));
  const field = document.querySelector<HTMLInputElement>('[aria-label="讨论议题"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "排期");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "立即开会")!
      .click(),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(document.body.textContent).toContain("会议室已打开");
  });
  const meetingCalls = request.mock.calls.filter(([url]) =>
    String(url).includes("/api/v1/torchling/ai-meetings"),
  );
  expect(meetingCalls.length).toBeGreaterThan(0);
  for (const [, init] of meetingCalls)
    expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("org-b");
  const preflight = meetingCalls.find(([url]) => String(url).endsWith("/preflight"));
  expect(JSON.parse(String(preflight?.[1]?.body)).spaceId).toBe("org-b");
  expect(host.querySelector("output")?.textContent).toBe("/w/workbench?spaceId=home");
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "返回圆桌列表")!
      .click(),
  );
  expect(document.body.textContent).toContain("讨论议题");
  expect(host.querySelector("output")?.textContent).toBe("/w/workbench?spaceId=home");
});

it("blocks launch when preflight returns fewer than two seats", async () => {
  request.mockImplementation(async (url: string) => {
    if (String(url).startsWith("/api/v1/torchling/ai-meetings?"))
      return Response.json({ ok: true, items: [], nextCursor: null, counts: {} });
    if (String(url).endsWith("/preflight"))
      return Response.json({
        ok: true,
        rate: { version: "cny-720-v1" },
        similarDecisions: [],
        suggestedParticipants: [seats[0]],
        eligibleOwners: [],
        warnings: [],
      });
    throw Error(`Unexpected ${url}`);
  });
  await mount();
  await act(async () => {
    openAiOrgRoundtable({ uid: "u", teamId: "team-a", spaceId: "org-a", name: "甲组" });
  });
  await vi.waitFor(() => expect(document.body.textContent).toContain("讨论议题"));
  const field = document.querySelector<HTMLInputElement>('[aria-label="讨论议题"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "人手");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "立即开会")!
      .click(),
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("当前组织在岗席位不足 2 位"));
  expect(request.mock.calls.some(([url]) => url === "/api/v1/torchling/ai-meetings")).toBe(false);
});

it("lets a surviving host take over after the first host unmounts", async () => {
  await mount("/w/workbench", "u", 2, true);
  await mount("/w/workbench", "u", 2, false);
  await act(async () => {
    openAiOrgRoundtable({ uid: "u", teamId: "team-a", spaceId: "org-a", name: "甲组" });
  });
  await vi.waitFor(() => expect(document.body.textContent).toContain("讨论议题"));
  expect(document.body.textContent).toContain("圆桌讨论");
});

it("resets roundtable state when the organization or signed-in account changes", async () => {
  await mount();
  await act(async () => {
    openAiOrgRoundtable({ uid: "u", teamId: "team-a", spaceId: "org-a", name: "甲组" });
  });
  await vi.waitFor(() => expect(document.body.textContent).toContain("讨论议题"));
  await act(async () => typeTopic("甲议题"));
  expect(document.querySelector<HTMLInputElement>('[aria-label="讨论议题"]')?.value).toBe("甲议题");
  await act(async () => {
    openAiOrgRoundtable({ uid: "u", teamId: "team-b", spaceId: "org-b", name: "乙组" });
  });
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLInputElement>('[aria-label="讨论议题"]')?.value).toBe(""),
  );
  await act(async () => typeTopic("乙议题"));
  await mount("/w/workbench", "v");
  await vi.waitFor(() => expect(document.body.textContent).not.toContain("讨论议题"));
});
