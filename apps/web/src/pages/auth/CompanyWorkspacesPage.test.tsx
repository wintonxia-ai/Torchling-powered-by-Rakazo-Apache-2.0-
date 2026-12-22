// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { CompanyWorkspacesPage } from "./CompanyWorkspacesPage";

vi.mock("@rakazo/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/ui-web")>()),
  OptionSelect: ({ id, onValueChange }: { id: string; onValueChange: (s: string) => void }) => (
    <button
      type="button"
      id={id}
      onClick={() => onValueChange(id === "ws-bot" ? "candidate" : "limited")}
    >
      指定成员
    </button>
  ),
}));
afterEach(() => vi.unstubAllGlobals());
it.each(["owner", "admin", "member", "closed"])(
  "binds %s to the public directory and excludes the applicant",
  async (uid) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    const path = "/api/v1/torchling/stage-a/approvers";
    const request = vi.fn<typeof fetch>(async (url) =>
      Response.json(
        url === path
          ? { uid, approverIds: uid === "owner" ? [] : ["owner"] }
          : String(url).endsWith("overview")
            ? {
                uid,
                spaces: [
                  {
                    id: "home",
                    name: "私人",
                    kind: "private",
                    bots: [{ id: "candidate", name: "助手", eligible: true }],
                    humans: [],
                  },
                ],
              }
            : {
                uid,
                admin: uid !== "member",
                spaces: [
                  { id: "home", kind: "private" },
                  { id: "test-shared", kind: "shared" },
                ],
                posts: [],
                bots: [],
                people: [
                  { id: "owner", name: "甲" },
                  { id: "member", name: "丙" },
                ],
                requests: [],
              },
        { headers: uid === "closed" ? {} : { "X-Torchling-Live": "enabled" } },
      ),
    );
    vi.stubGlobal("fetch", request);
    try {
      await act(async () =>
        root.render(
          <MemoryRouter>
            <CompanyWorkspacesPage section="bot" embedded />
          </MemoryRouter>,
        ),
      );
      expect(request.mock.calls.some(([url]) => url === path)).toBe(false);
      expect(host.querySelector("#post-name")).toBeNull();
      await act(async () => host.querySelector<HTMLButtonElement>("#ws-bot")!.click());
      for (const id of [
        "ws-bot",
        "post-name",
        "bot-reason",
        "post-intro",
        "post-brief",
        "audience-kind",
      ])
        expect(host.querySelector("#" + id)).toBeTruthy();
      expect(
        [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("提交岗位申请"))
          ?.disabled,
      ).toBe(true);
      await act(async () => host.querySelector<HTMLButtonElement>("#audience-kind")!.click());
      const allowed = uid === "owner" || uid === "admin";
      expect(request.mock.calls.some(([url]) => url === path)).toBe(allowed);
      if (allowed)
        expect(request).toHaveBeenCalledWith(
          path,
          expect.objectContaining({ headers: { "x-rakazo-space-id": "test-shared" } }),
        );
      expect(host.textContent?.includes("申请人须回避")).toBe(allowed);
      expect(host.textContent?.includes("甲（可审批）")).toBe(uid === "admin");
      expect(host.querySelector<HTMLInputElement>('input[value="none"]')?.checked).toBe(true);
      expect(host.querySelectorAll('fieldset input[type="checkbox"]:checked')).toHaveLength(
        uid === "admin" ? 1 : 0,
      );
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  },
);
