// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProjectDecisionPage } from "./ProjectDecisionPage";

vi.mock("../../components/account/ConfirmIdentityDialog", () => ({
  useIdentityConfirmation: () => ({
    withIdentityConfirmation: (action: () => Promise<unknown>) => action(),
    identityDialog: null,
  }),
}));
vi.mock("../../lib/query/rpc", () => ({
  selectedSpaceId: () => "example-space",
  SPACE_SELECTED_EVENT: "space-switch",
}));

const id = "a00420d4-19c9-4983-93b2-bcdfbf585986";
const receipt = () =>
  Response.json({
    traceId: id,
    events: [
      {
        phase: "write",
        reason: "GRANT_REVOKED",
        recordedAt: "2026-01-01T00:00:00.000Z",
        revocationTrace: id,
      },
    ],
  });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const request = vi.fn<typeof fetch>();
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset();
  vi.stubGlobal("fetch", request);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ProjectDecisionPage />
      </MemoryRouter>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function enter(value: string) {
  const field = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() {
  await act(async () => {
    container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
it("shows scoped audit results and removes the previous result after a refusal", async () => {
  request
    .mockResolvedValueOnce(receipt())
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await enter(id);
  await submit();
  expect(request).toHaveBeenCalledWith(
    "/api/v1/torchling/governance/decisions/" + id,
    expect.objectContaining({
      credentials: "same-origin",
      headers: { "x-rakazo-space-id": "example-space" },
    }),
  );
  expect(container.textContent).toContain("授权已撤销");
  expect(container.textContent).toContain("关联撤销追踪号");
  await submit();
  expect(container.textContent).not.toContain("GRANT_REVOKED");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("没有可查看");
});
it("discards an in-flight result when the user changes space", async () => {
  const release = deferred<Response>();
  request.mockImplementationOnce(() => release.promise);
  await enter(id);
  await submit();
  await act(async () => {
    window.dispatchEvent(new Event("space-switch"));
    release.resolve(receipt());
  });
  expect(container.textContent).not.toContain("GRANT_REVOKED");
  expect(container.querySelector("button")?.disabled).toBe(false);
});
it("rejects an invalid trace locally", async () => {
  await enter("invalid");
  await submit();
  expect(container.textContent).toContain("完整的任务追踪号");
  expect(request).not.toHaveBeenCalled();
});
