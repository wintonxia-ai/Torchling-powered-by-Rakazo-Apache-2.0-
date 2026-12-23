// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dictate, MessageTools } from "./MessageTools";

const audio = vi.hoisted(() => ({
  status: vi.fn(),
  browser: vi.fn(),
  listen: vi.fn(),
  stop: vi.fn(),
  submitHold: vi.fn(),
  subscribe: vi.fn(),
  state: { status: "idle" },
}));
vi.mock("../../../lib/query/space-rpc", () => ({
  useSpaceRpc: () => ({ voice: { status: audio.status } }),
}));
vi.mock("../../../lib/calls/call-session", () => ({
  getSnapshot: () => null,
  useCallSession: () => null,
}));
vi.mock("../../../lib/calls/dictation", () => ({
  dictation: audio,
  webSpeechAvailable: audio.browser,
}));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const insert = vi.fn();
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  audio.status.mockResolvedValue({ transcribe: false });
  audio.browser.mockReturnValue(true);
  audio.subscribe.mockReturnValue(vi.fn());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <Dictate insert={insert} />
        <MessageTools target={{ id: "1", body: "确认日期" }} />
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const click = async (label: string) =>
  act(async () => host.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')?.click());
it.each([true, false])(
  "uses the configured cloud before the browser (transcribe=%s) and inserts one final transcript",
  async (cloud) => {
    audio.status.mockResolvedValue({ transcribe: cloud });
    audio.listen.mockImplementation(async (options) => {
      const update = audio.subscribe.mock.calls[0]?.[0];
      update({ status: "listening", transcript: "" });
      audio.submitHold.mockImplementation(() => {
        update({ status: "idle", transcript: "" });
        options.onFinal("核对日期");
      });
    });
    await click("语音听写");
    expect(audio.listen).toHaveBeenCalledWith(
      expect.objectContaining({ transcribe: cloud, autoLanguage: cloud, mode: "hold" }),
    );
    expect(host.textContent).toContain(cloud ? "企业语音听写中" : "浏览器听写中");
    await click("完成听写");
    expect(insert).toHaveBeenCalledExactlyOnceWith("核对日期");
    expect(host.textContent).not.toContain("重试");
  },
);
it("offers configuration when neither service is available", async () => {
  audio.browser.mockReturnValue(false);
  await click("语音听写");
  expect(audio.listen).not.toHaveBeenCalled();
  expect(host.textContent).toContain("企业语音设置");
});
it("ignores a late transcript after cancellation", async () => {
  await click("语音听写");
  await click("取消听写");
  expect(audio.stop).toHaveBeenCalledWith("cancel");
  audio.listen.mock.calls[0]?.[0].onFinal("过期");
  expect(insert).not.toHaveBeenCalled();
});
it("reads only the current body and supports stopping", async () => {
  const synth = { speak: vi.fn(), cancel: vi.fn() };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(public text: string) {}
    },
  );
  await click("朗读");
  expect(synth.speak).toHaveBeenCalledWith(expect.objectContaining({ text: "确认日期" }));
  await click("停止朗读");
  expect(synth.cancel).toHaveBeenCalledTimes(1);
});

it("keeps enterprise audio off browser speech while transcription is offline", async () => {
  audio.status.mockResolvedValue({ enterprise: true, transcribe: false });
  await click("语音听写");
  expect(audio.browser).not.toHaveBeenCalled();
  expect(audio.listen).not.toHaveBeenCalled();
  expect(host.textContent).toContain("重试");
});
