// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { speaker } from "../../lib/calls/tts";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { BotVoiceCard } from "./BotVoiceCard";

describe("BotVoiceCard", () => {
  let root: ReturnType<typeof createQueryRoot>;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
    vi.unstubAllGlobals();
  });

  const readyStatus = {
    configured: true,
    ready: true,
    transcribe: true,
    enterprise: true,
    provider: "openai-compatible",
    voiceId: "zf_xiaoxiao",
  };

  const voicesList = [
    { id: "zf_xiaoxiao", label: "晓晓" },
    { id: "zm_yunxi", label: "云希", description: "沉稳男声" },
  ];

  async function renderCard(props: Partial<Parameters<typeof BotVoiceCard>[0]> = {}) {
    await act(async () => {
      root.render(
        <QueryUserProvider value="u1">
          <SpaceRpcProvider spaceId="space-1">
            <BotVoiceCard
              botId="bot-1"
              spaceId="space-1"
              voiceId="zf_xiaoxiao"
              autoSpeak={false}
              editable
              voiceStatus={readyStatus}
              voiceRpc={{ voices: vi.fn(async () => voicesList) }}
              onSave={vi.fn()}
              {...props}
            />
          </SpaceRpcProvider>
        </QueryUserProvider>,
      );
    });
    await act(flush);
  }

  it("switches voices, toggles autoSpeak, and prevents double-clicks during preview", async () => {
    const onSave = vi.fn(async () => undefined);
    let resolveSpeak!: (value: string | undefined) => void;
    const speakSpy = vi.spyOn(speaker, "speak").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSpeak = resolve;
        }),
    );

    await renderCard({ onSave });

    expect(host.textContent).toContain("对话声音");
    expect(host.textContent).toContain("晓晓");

    // Change voice via OptionSelect combobox
    const trigger = host.querySelector<HTMLElement>('[role="combobox"]');
    expect(trigger).toBeTruthy();
    await act(async () => trigger!.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) =>
      node.textContent?.includes("云希"),
    );
    expect(option).toBeTruthy();
    await act(async () => option!.click());
    expect(onSave).toHaveBeenCalledWith({ voiceId: "zm_yunxi" });

    // Toggle autoSpeak
    const toggle = host.querySelector<HTMLElement>('[role="switch"]');
    expect(toggle).toBeTruthy();
    await act(async () => toggle!.click());
    expect(onSave).toHaveBeenCalledWith({ autoSpeak: true });

    // Preview button calls speaker.speak and blocks rapid double-click while in flight
    const preview = host.querySelector<HTMLButtonElement>('[data-testid="bot-voice-preview"]');
    expect(preview).toBeTruthy();
    await act(async () => preview!.click());
    expect(preview!.disabled).toBe(true);
    await act(async () => preview!.click());
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy).toHaveBeenCalledWith("你好，这是我回复时的对话声音。", {
      spaceId: "space-1",
      voiceId: "zf_xiaoxiao",
    });

    await act(async () => {
      resolveSpeak(undefined);
      await flush();
    });
    expect(preview!.disabled).toBe(false);
  });

  it("renders strictly read-only without interactive controls when editable is false", async () => {
    const onSave = vi.fn();
    await renderCard({ editable: false, onSave, autoSpeak: true });

    expect(host.textContent).toContain("只读");
    expect(host.textContent).toContain("晓晓");
    expect(host.textContent).toContain("自动朗读回复：已开启");
    expect(host.querySelector('[role="combobox"]')).toBeNull();
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host.querySelector('[data-testid="bot-voice-preview"]')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows a friendly Chinese hint when enterprise voice TTS is not configured", async () => {
    await renderCard({
      voiceStatus: {
        configured: false,
        ready: false,
        transcribe: false,
        enterprise: true,
        provider: null,
        voiceId: "",
      },
      voiceId: null,
    });

    expect(host.textContent).toContain("企业暂未启用语音朗读服务");
    expect(host.querySelector('[role="combobox"]')).toBeNull();
    expect(host.querySelector('[data-testid="bot-voice-preview"]')).toBeNull();
  });
});
