import { expect, it } from "vitest";
import { defaultDocRightWidth, fitColumns, resetColumn } from "./columns";
import { fitTaskHeight } from "./task-split";
import { route } from "./use-insight";

it("keeps the same preferred sidebars in both views with a readable center", () => {
  const pref = { left: 300, right: 336 };
  expect(fitColumns(pref, 1450, true)).toEqual(pref);
  for (const w of [940, 1024, 1190, 1200, 1330, 1580]) {
    const next = fitColumns({ left: 900, right: 900 }, w, true);
    expect(next.left).toBeGreaterThanOrEqual(240);
    expect(next.right).toBeGreaterThanOrEqual(280);
    expect(next.left).toBeLessThanOrEqual(460);
    expect(next.right).toBeLessThanOrEqual(540);
    expect(w - next.left - next.right).toBeGreaterThanOrEqual(420);
  }
  expect(fitColumns({ left: 450, right: 530 }, 682, false).left).toBe(262);
});
it("partitions the same Bot by direct conversation, supervision and project", () => {
  const focus = { uid: "me", bot: "b" };
  const paths = [
    { thread: "t" },
    { assignment: "s" },
    { service: true },
    { service: true, project: "甲" },
  ].map((m) => route({ ...focus, ...m }, "context"));
  expect(new Set(paths).size).toBe(4);
  expect(paths[3]).toContain("project=" + encodeURIComponent("甲"));
});
it("resets only the selected preference even if the viewport was temporarily narrower", () => {
  const saved = { left: 364, right: 386 };
  expect(resetColumn(saved, "left")).toEqual({ left: 300, right: 386 });
  expect(resetColumn(saved, "right")).toEqual({ left: 364, right: 336 });
  expect(saved).toEqual({ left: 364, right: 386 });
});

it("reserves just the task header when dragged to the bottom and clamps the upper edge", () => {
  expect(fitTaskHeight(-10, 720)).toBe(44);
  expect(fitTaskHeight(260, 720)).toBe(260);
  expect(fitTaskHeight(1200, 720)).toBe(720);
  expect(fitTaskHeight(450, 110)).toBe(44);
});

it("supports a wider right split-doc column while preserving at least 380px center chat width", () => {
  expect(defaultDocRightWidth(1280, 300)).toBe(490);
  expect(defaultDocRightWidth(1440, 300)).toBe(560);
  expect(defaultDocRightWidth(1920, 300)).toBe(560);
  for (const w of [1280, 1366, 1440, 1680, 1920]) {
    const def = fitColumns({ left: 300, right: defaultDocRightWidth(w, 300) }, w, true, "doc");
    expect(w - def.left - def.right).toBeGreaterThanOrEqual(380);
    const draggedMax = fitColumns({ left: 460, right: 1400 }, w, true, "doc");
    expect(draggedMax.left).toBeGreaterThanOrEqual(240);
    expect(draggedMax.right).toBeGreaterThanOrEqual(280);
    expect(w - draggedMax.left - draggedMax.right).toBeGreaterThanOrEqual(380);
  }
});
