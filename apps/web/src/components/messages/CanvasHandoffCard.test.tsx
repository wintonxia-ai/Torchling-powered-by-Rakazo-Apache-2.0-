// @vitest-environment jsdom
import type { CanvasHandoffBlock } from "@rakazo/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasHandoffCard } from "./CanvasHandoffCard";

const BINDING_ID = "11111111-1111-4111-8111-111111111111";

function makeBlock(overrides: Partial<CanvasHandoffBlock> = {}): CanvasHandoffBlock {
  return {
    kind: "canvas_handoff",
    resourceId: "res-001",
    resourceType: "workspace_canvas",
    title: "协同草稿快照",
    summary: "已完成基础条目整理，可打开画布继续微调",
    rev: 5,
    anchorLabel: "主工作区",
    thumbnailUrl: "https://cdn.example.com/snapshots/preview.png",
    statusBadge: "可编辑",
    actionLabel: "打开画布",
    bindingId: BINDING_ID,
    ...overrides,
  };
}

describe("RT-15 & RT-12: CanvasHandoffCard zero-XSS, safe thumbnail, monotonic rev, zero internal codes", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses to render <img> for .svg, .SVG, .svg?v=1, .svg#x, data:image/svg+xml, javascript:, and http: thumbnails", async () => {
    const maliciousUrls = [
      "https://cdn.example.com/evil.svg",
      "https://cdn.example.com/evil.SVG",
      "https://cdn.example.com/evil.svg?v=1",
      "https://cdn.example.com/evil.svg#x",
      "https://cdn.example.com/evil%2esvg",
      "data:image/svg+xml,<svg onload=alert(1)>",
      "javascript:alert(1)",
      "http://cdn.example.com/insecure.png",
    ];

    for (const badUrl of maliciousUrls) {
      await act(async () => {
        root.render(<CanvasHandoffCard block={makeBlock({ thumbnailUrl: badUrl })} />);
      });
      expect(host.querySelector("img"), `must not render <img> for ${badUrl}`).toBeNull();
      expect(
        host.querySelector('[data-testid="canvas-handoff-thumbnail-fallback"]'),
        `must render fallback icon for ${badUrl}`,
      ).toBeTruthy();
    }
  });

  it("renders valid https bitmap thumbnail and falls back gracefully on image load error", async () => {
    await act(async () => {
      root.render(<CanvasHandoffCard block={makeBlock()} />);
    });
    const img = host.querySelector<HTMLImageElement>('[data-testid="canvas-handoff-thumbnail"]');
    expect(img).toBeTruthy();
    expect(img?.getAttribute("src")).toBe("https://cdn.example.com/snapshots/preview.png");

    await act(async () => {
      img?.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector('[data-testid="canvas-handoff-thumbnail"]')).toBeNull();
    expect(host.querySelector('[data-testid="canvas-handoff-thumbnail-fallback"]')).toBeTruthy();
  });

  it("renders HTML/XSS payloads as escaped React text nodes with zero injected elements", async () => {
    const xssTitle = '<img src=x onerror="window.__xss=1">恶意标题';
    const xssSummary = "<script>window.__xss=2</script><svg onload=alert(1)>摘要内容";

    await act(async () => {
      root.render(
        <CanvasHandoffCard
          block={makeBlock({
            title: xssTitle,
            summary: xssSummary,
            thumbnailUrl: "https://cdn.example.com/blocked.svg",
          })}
        />,
      );
    });

    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("script")).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    expect(host.querySelector('[data-testid="canvas-handoff-title"]')?.textContent).toBe(xssTitle);
    expect(host.querySelector('[data-testid="canvas-handoff-summary"]')?.textContent).toBe(
      xssSummary,
    );
  });

  it("scrubs internal enum codes (mat_l1/doc_draft/gate_model) and falls back to generic Chinese placeholders", async () => {
    const legacy = ["Living", "Nexus"].join(" ");
    await act(async () => {
      root.render(
        <CanvasHandoffCard
          block={makeBlock({
            title: "mat_l1",
            summary: `当前草稿包含 doc_draft 与 gate_model (${legacy})`,
            statusBadge: "gate_model",
            actionLabel: "doc_draft",
          })}
        />,
      );
    });

    const fullText = host.textContent ?? "";
    expect(fullText).not.toMatch(/mat_l[123]|doc_draft|gate_model/i);
    expect(fullText).not.toContain(legacy);
    expect(host.querySelector('[data-testid="canvas-handoff-title"]')?.textContent).toBe(
      "画布协同任务",
    );
    expect(host.querySelector('[data-testid="canvas-handoff-status"]')?.textContent).toBe("处理中");
    expect(host.querySelector('[data-testid="canvas-handoff-open"]')?.textContent).toContain(
      "打开画布",
    );
  });

  it("enforces monotonic rev protection (ignores stale rev=4 and duplicate rev=5, accepts rev=6)", async () => {
    await act(async () => {
      root.render(
        <CanvasHandoffCard
          block={makeBlock({ rev: 5, summary: "版本5摘要", statusBadge: "版本5状态" })}
        />,
      );
    });
    expect(host.querySelector('[data-testid="canvas-handoff-rev"]')?.textContent).toBe("v5");
    expect(host.querySelector('[data-testid="canvas-handoff-summary"]')?.textContent).toBe(
      "版本5摘要",
    );

    // Delayed older rev=4 must be ignored.
    await act(async () => {
      root.render(
        <CanvasHandoffCard
          block={makeBlock({ rev: 4, summary: "陈旧版本4", statusBadge: "旧状态" })}
        />,
      );
    });
    expect(host.querySelector('[data-testid="canvas-handoff-rev"]')?.textContent).toBe("v5");
    expect(host.querySelector('[data-testid="canvas-handoff-summary"]')?.textContent).toBe(
      "版本5摘要",
    );

    // Duplicate rev=5 must be idempotently ignored.
    await act(async () => {
      root.render(
        <CanvasHandoffCard
          block={makeBlock({ rev: 5, summary: "重复版本5改写", statusBadge: "重复状态" })}
        />,
      );
    });
    expect(host.querySelector('[data-testid="canvas-handoff-rev"]')?.textContent).toBe("v5");
    expect(host.querySelector('[data-testid="canvas-handoff-summary"]')?.textContent).toBe(
      "版本5摘要",
    );

    // Newer rev=6 advances cleanly.
    await act(async () => {
      root.render(
        <CanvasHandoffCard
          block={makeBlock({
            rev: 6,
            summary: "最新保存版本6",
            statusBadge: "已保存",
            terminal: true,
          })}
        />,
      );
    });
    expect(host.querySelector('[data-testid="canvas-handoff-rev"]')?.textContent).toBe("v6");
    expect(host.querySelector('[data-testid="canvas-handoff-summary"]')?.textContent).toBe(
      "最新保存版本6",
    );
    expect(host.querySelector('[data-testid="canvas-handoff-terminal"]')).toBeTruthy();
  });
});
