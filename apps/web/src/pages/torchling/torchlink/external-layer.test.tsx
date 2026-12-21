// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useExternalLayer } from "./external-layer";

const week = "2026-12-14";
function Layer() {
  const external = useExternalLayer({
    uid: "u",
    spaceId: "home",
    weeks: [week],
    search: "",
    enabled: true,
  });
  const day = new Date(2026, 11, 16);
  return (
    <>
      {external.marker(day, "count")}
      <section>{external.entries(day)}</section>
      {external.controls}
    </>
  );
}

it("shows only an external count in the grid and a complete, read-only range in the selected day", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const key = ["torchling", "u", "torchlink", "home"];
  client.setQueryData([...key, "status"], true);
  client.setQueryData(
    [...key, "week", week],
    [
      {
        id: "s",
        date: "2026-12-16",
        startTime: "10:00",
        endTime: "11:15",
        label: "外部可约",
        detail: "访客 · Asia/Shanghai",
      },
    ],
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Layer />
        </QueryClientProvider>,
      ),
    );
    expect(host.querySelector("#count")?.textContent).toContain("1");
    expect(host.querySelector("#count")?.textContent).not.toContain("10:00");
    const summary = host.querySelector("section")!;
    expect(summary.textContent).toContain("10:00–11:15");
    expect(summary.textContent).toContain("只读");
    expect(summary.textContent).toContain("外部可约");
    expect(summary.querySelector("button,[title],[tabindex]")).toBeNull();
    await act(async () =>
      host.querySelector<HTMLElement>('[aria-label="外部会议与忙闲"]')!.click(),
    );
    expect(host.textContent).not.toContain("10:00");
    expect(host.querySelector("#count")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});
