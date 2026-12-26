import { expect, it } from "vitest";
import { command, mailKey, result, safeDraft, validMailRequest } from "./mail-bridge";

const req = {
  v: 1 as const,
  requestId: "req",
  type: "mail.toSchedule" as const,
  threadId: "thread",
  messageId: "message",
  mailboxId: "box",
  issuedAt: new Date().toISOString(),
  nonce: "n",
  payload: { senderEmail: "ignored", subject: "subject", html: "body", attachmentId: "a" },
};
it("keeps recipients, body, files and sender instructions outside the command", () => {
  const scheduled = command(req, { start: new Date("2027-01-01T12:00:00Z") });
  expect(scheduled).toMatchObject({ endAt: "2027-01-01T13:00:00.000Z" });
  expect(JSON.stringify(scheduled)).not.toMatch(/subject|ignored|html|attendees|attachmentId/);
  const task = command(
    { ...req, type: "mail.toTask" },
    { start: new Date("2027-01-01T12:00:00Z") },
  );
  expect(task).toMatchObject({ type: "mail.toTask", startAt: "2027-01-01T12:00:00.000Z" });
  expect("endAt" in task).toBe(false);
  expect(validMailRequest(req, "box")).toBe(true);
  expect(validMailRequest(req, "other")).toBe(false);
  expect(validMailRequest({ ...req, issuedAt: "invalid" }, "box")).toBe(false);
  expect(() => command({ ...req, type: "mail.saveAttachment" }, {})).toThrow();
});
it("rejects invalid dates cleanly and preserves optional host action result messages", () => {
  expect(() => command(req, { start: new Date("invalid") })).toThrow("请选择有效时间");
  expect(() => command({ ...req, type: "mail.toTask" }, { start: new Date("invalid") })).toThrow(
    "请选择有效时间",
  );
  expect(result("r1", "denied")).toEqual({
    v: 1,
    type: "host.action.result",
    requestId: "r1",
    status: "denied",
    resourceRef: undefined,
  });
  expect(result("r2", "denied", undefined, "请选择有效时间")).toEqual({
    v: 1,
    type: "host.action.result",
    requestId: "r2",
    status: "denied",
    resourceRef: undefined,
    message: "请选择有效时间",
  });
});
it("prefills a human draft with no recipients, send method or bot identity", () => {
  expect(safeDraft("a\nb", "ok")).toEqual({
    subject: "a b",
    mode: "new",
    senderMode: "human",
    body: "ok",
    to: [],
    cc: [],
  });
});
it("isolates every mailbox scope dimension", () => {
  const initial = ["u", "o", "s", "m", 1, 2] as const;
  for (let i = 0; i < initial.length; i++) {
    const changed = initial.map((v, n) =>
      n === i ? (typeof v === "number" ? v + 1 : v + "2") : v,
    );
    expect(mailKey(...initial)).not.toBe(mailKey(...(changed as Parameters<typeof mailKey>)));
  }
});
