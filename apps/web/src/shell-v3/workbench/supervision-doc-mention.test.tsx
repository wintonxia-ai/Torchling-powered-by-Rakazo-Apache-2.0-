// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentMentionPicker } from "../../pages/shell/composer/DocumentMentionPicker";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

describe("Supervision DocumentMentionPicker", () => {
  const target = {
    uid: "u-1",
    spaceId: "space-500kw",
    botId: "bot-project",
    assignmentId: "assign-500kw",
  };

  it("renders @文档 choices for an authorized supervision space and inserts a verified link", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fetch = vi.fn(async (url: string) => {
      expect(url).toContain("assignmentId=assign-500kw");
      return Response.json({
        uid: "u-1",
        hasAccess: true,
        rows: [
          {
            disk: "11111111-1111-4111-8111-111111111111",
            kind: "project",
            driveName: "500kW项目微盘",
            native: "space-500kw",
            docId: "22222222-2222-4222-8222-222222222222",
            revisionId: "33333333-3333-4333-8333-333333333333",
            name: "500kW合同.docx",
            parent: null,
            folder: null,
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetch);

    const change = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <DocumentMentionPicker
            draft="请审核 @"
            draftKey="supervision:assign-500kw:bot-project"
            target={target}
            mention={{ start: 4, end: 5, query: "" }}
            change={change}
          />
        </QueryClientProvider>,
      );
    });
    await flush();

    expect(host.textContent).toContain("@文档");
    expect(host.textContent).toContain("引用微盘文件");
    expect(host.textContent).toContain("500kW合同.docx");

    const itemButton = [...host.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("500kW合同.docx"),
    );
    expect(itemButton).toBeTruthy();
    await act(async () => {
      itemButton?.click();
    });

    expect(change).toHaveBeenCalledOnce();
    const inserted = String(change.mock.calls[0]?.[0] ?? "");
    expect(inserted).toContain("[@文档 500kW合同.docx](/w/space/project?");
    expect(inserted).toContain("spaceId=space-500kw");

    await act(async () => root.unmount());
    queryClient.clear();
  });

  it("hides the @文档 picker completely when the supervision space has no WeDrive grant", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ uid: "u-1", hasAccess: false, rows: [] })),
    );

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <DocumentMentionPicker
            draft="@"
            draftKey="supervision:assign-500kw:bot-project"
            target={target}
            mention={{ start: 0, end: 1, query: "" }}
            change={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });
    await flush();

    expect(host.querySelector('[data-testid="mention-document-entry"]')).toBeNull();
    expect(host.textContent).not.toContain("@文档");

    await act(async () => root.unmount());
    queryClient.clear();
  });
});
