// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { AppointmentWorkspace, endpoint } from "./AppointmentsPage";

it("keeps pending requests visible and refreshes decision controls with the seat", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createQueryRoot(host);
  let canDecide = false;
  const request = vi.fn<typeof fetch>(async () =>
    Response.json({
      canDecide,
      subjects: [],
      positions: [],
      next: null,
      requests: [
        {
          id: "11111111-1111-4111-a111-111111111111",
          digest: "a".repeat(64),
          bot: "周报助手",
          operation: "appoint",
          state: "requested",
          justification: "汇总周报",
          position: "资料整理",
          revision: 1,
          validUntil: String(Math.floor(Date.now() / 1000) + 3600),
        },
      ],
    }),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  const actions = () => [...host.querySelectorAll<HTMLButtonElement>("tbody button")];
  const hint = "当前账号仅具备队列查看权限，审批需所有者授予公共岗审批席位";
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <AppointmentWorkspace
            space="shared"
            reviewSpace="home"
            embedded
            historyOnly
            queue="pending"
          />
        </MemoryRouter>,
      ),
    );
    expect(request.mock.calls[0]?.[0]).toBe(endpoint + "?queue=pending");
    expect(host.textContent).toContain("周报助手");
    expect(host.textContent).toContain(hint);
    expect(actions().map((b) => b.disabled)).toEqual([true, true]);
    await act(async () => {
      for (const action of actions()) action.click();
    });
    expect(request).toHaveBeenCalledTimes(1);
    canDecide = true;
    await act(async () =>
      [...host.querySelectorAll("button")].find((b) => b.textContent === "刷新")!.click(),
    );
    expect(host.textContent).not.toContain(hint);
    expect(actions().map((b) => b.disabled)).toEqual([false, false]);
  } finally {
    await act(async () => root.unmount());
    root.queryClient.clear();
    host.remove();
    vi.unstubAllGlobals();
  }
});
