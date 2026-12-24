import { privateCalendarWrite } from "@rakazo/core";
import { expect, it, vi } from "vitest";
import {
  checkCalendarRevision,
  verifyCalendarTarget,
} from "../../personal-calendar/verify-target.js";
import type { RunContext } from "../assembly/run-context.js";
import { hasExternalMail } from "../assembly/run-trust.js";
import { refusalCode } from "../turn/tool-refusal.js";
import { gateToolCall } from "./run-tool-gate.js";

const proof = {
  ownerId: "owner",
  personal: true,
  shared: false,
  attendees: 0,
  ics: false,
  outbound: false,
  tainted: false,
};
const operation = {
  action: "create_calendar_event" as const,
  input: {
    calendar: { accountId: "a", calendarId: "cal", source: "connected" as const },
    event: {
      title: "Review",
      timing: {
        allDay: false as const,
        start: "2027-01-01T10:00Z",
        end: "2027-01-01T11:00Z",
        timeZone: "UTC",
      },
    },
  },
};
function fixture() {
  const attested = {
    ...proof,
    revision: "v1",
    calendarId: "cal",
    accountId: "a",
    recurring: false,
  };
  const provider = {
    supportsCalendar: () => true,
    calendarIfPrivate: vi.fn(),
    verifyCalendarTarget: vi.fn(async () => attested),
  };
  const ctx = {
    state: { tainted: false },
    run: { id: "r", spaceId: "s", userId: "owner" },
    context: { connectedConnections: [{ id: "a" }] },
    trust: { receivedOutsideMessage: async () => false },
    deps: {
      prisma: {
        connection: {
          findFirst: async () => ({
            id: "a",
            connectorId: "c",
            provider: "p",
            displayName: "Test",
          }),
        },
      },
      connectors: { managed: () => ({ calendarProvider: provider }) },
    },
  } as unknown as RunContext;
  return { ctx, attested, provider };
}
it("requires all seven independent fields", () => {
  expect(privateCalendarWrite("create_calendar_event", "owner", proof)).toBe(true);
  for (const key of Object.keys(proof))
    expect(
      privateCalendarWrite("create_calendar_event", "owner", { ...proof, [key]: undefined }),
    ).toBe(false);
  expect(privateCalendarWrite("create_calendar_event", "other", proof)).toBe(false);
});
it("rechecks the exact account, calendar and provider revision at execution", async () => {
  const { ctx, attested } = fixture();
  expect(await verifyCalendarTarget(ctx, operation)).toEqual(proof);
  attested.revision = "v2";
  expect(await checkCalendarRevision(ctx, operation, "p", "c")).toBe(false);
  await verifyCalendarTarget(ctx, operation);
  expect(await checkCalendarRevision(ctx, operation, "other", "c")).toBe(false);
  await verifyCalendarTarget(ctx, operation);
  expect(await checkCalendarRevision(ctx, operation, "p", "c")).toBe("v2");
});
it.each([
  { accountId: "different" },
  { calendarId: "different" },
  { ownerId: "other" },
  { attendees: 1 },
  { shared: true },
  { personal: false },
  { outbound: true },
  { tainted: true },
  { recurring: true },
  { revision: "" },
  { ics: true },
])("refuses an unsafe attestation %j", async (patch) => {
  const { ctx, attested } = fixture();
  Object.assign(attested, patch);
  expect(await verifyCalendarTarget(ctx, operation)).toBeUndefined();
});
it("does not accept device, recurrence or missing provider evidence", async () => {
  const { ctx, provider } = fixture();
  expect(
    await verifyCalendarTarget(ctx, {
      ...operation,
      input: { ...operation.input, calendar: { ...operation.input.calendar, source: "device" } },
    }),
  ).toBeUndefined();
  expect(
    await verifyCalendarTarget(ctx, {
      ...operation,
      input: {
        ...operation.input,
        event: { ...operation.input.event, recurrence: { frequency: "daily", interval: 1 } },
      },
    }),
  ).toBeUndefined();
  provider.verifyCalendarTarget.mockRejectedValueOnce(Error("offline"));
  expect(await verifyCalendarTarget(ctx, operation)).toBeUndefined();
});
it("prevents mail summaries and references from authorizing any tool or replay", async () => {
  expect(hasExternalMail('{"source":"external_mail","tainted":true}')).toBe(true);
  expect(hasExternalMail("[[external_mail:abc]]")).toBe(true);
  for (const name of ["create_calendar_event", "send_mail", "create_skill", "shell"]) {
    const blocked = await gateToolCall(
      { trust: { externalMail: true } } as RunContext,
      { name, approvedEffectKey: "replay" } as never,
      undefined,
    );
    expect("result" in blocked && refusalCode(blocked.result)).toBe("external_mail");
    expect(blocked).not.toHaveProperty("call");
  }
});
