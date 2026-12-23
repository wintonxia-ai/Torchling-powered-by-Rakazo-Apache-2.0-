import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { desktopPatch } from "../platform/win32/dsh-patch.js";
import { Headless, headless } from "./dsh.js";

async function collect<T>(stream: AsyncIterable<T>) {
  const out: T[] = [];
  for await (const item of stream) out.push(item);
  return out;
}
function fixture() {
  const stdin = new PassThrough(),
    stdout = new PassThrough(),
    terminate = vi.fn(async () => {
      stdout.end();
    });
  const wire = { stdin, stdout, terminate, exit: Promise.resolve({ code: 0, signal: null }) };
  return { wire, driver: new Headless(wire, "flash") };
}
const profile = { permissionMode: "read_only", reasoningEffort: "default" } as const;
it("keeps DSH tasks on stdin and forwards only message JSONL from the active session", async () => {
  const { wire, driver } = fixture();
  expect(headless("0.2.2-rc.1", true).args).toEqual([
    "headless",
    "--approval-policy",
    "never",
    "--json",
    "-",
  ]);
  await driver.open("work", "flash", profile);
  const input = "任务\n$special";
  const events = collect(driver.events(new AbortController().signal));
  await driver.prompt(input);
  expect(wire.stdin.read().toString()).toBe(input);
  for (const item of [
    { type: "session", sessionId: "s" },
    { type: "thinking", text: "hidden" },
    { type: "tool_result", text: "secret" },
    { type: "text", text: "ok" },
    { type: "final", sessionId: "s", reason: { kind: "completed" }, text: "ok" },
  ])
    wire.stdout.write(JSON.stringify(item) + "\n");
  wire.stdout.end();
  expect(await events).toMatchObject([
    { kind: "delta", channel: "message", text: "ok" },
    { kind: "terminal", status: "completed" },
  ]);
});
it("stops a DSH job tree on cancellation", async () => {
  const { wire, driver } = fixture();
  await driver.cancel();
  expect(wire.terminate).toHaveBeenCalledOnce();
});
it.each([
  "",
  '{"type":"final","sessionId":"other","reason":{"kind":"completed"},"text":"forged"}',
  '{"type":"error"}',
])("fails closed on missing or foreign completion %s", async (tail) => {
  const { wire, driver } = fixture();
  await driver.open("work", "flash", profile);
  await driver.prompt("task");
  wire.stdout.end('{"type":"session","sessionId":"s"}\n' + tail);
  await expect(collect(driver.events(new AbortController().signal))).rejects.toThrow();
});

it("will not place signed instructions on DSH stdin or in the account overlay", async () => {
  const { wire, driver } = fixture();
  await expect(
    driver.open("work", "flash", { ...profile, developerInstructions: "trusted" }),
  ).rejects.toThrow("harness_channel_unavailable");
  expect(() => desktopPatch("flash", "trusted")).toThrow("harness_channel_unavailable");
  expect(headless("1", true, true).args).not.toContain("danger-full-access");
  expect(wire.stdin.read()).toBeNull();
});
