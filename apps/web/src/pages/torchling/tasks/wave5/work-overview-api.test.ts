// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { getWorkOverview } from "./work-overview-api";

const project = {
  spaceId: "team",
  workId: "project-work",
  quick: true,
  taskNo: "",
  allowedActions: ["view"],
};
const personal = { ...project, spaceId: "home", workId: "private-work" };
const visibleSpaces = [
  { id: "team", kind: "project" },
  { id: "home", kind: "private" },
];

it.each([
  ["", [project, personal]],
  ["team", [project]],
  ["home", [personal]],
] as const)("reads authorized quick tasks with space filter '%s'", async (space, items) => {
  const params = new URLSearchParams({ limit: "50" });
  if (space) params.set("spaceId", space);
  const fetch = vi.fn(async () =>
    Response.json({ ok: true, visibleSpaces, groups: [], items, counts: { total: items.length } }),
  );
  vi.stubGlobal("fetch", fetch);
  const page = await getWorkOverview(params, new AbortController().signal);
  expect(page.items).toEqual(items);
  expect(page.counts.total).toBe(items.length);
  expect(fetch).toHaveBeenCalledWith(
    "/api/torchling/work-overview?" + params,
    expect.objectContaining({ cache: "no-store" }),
  );
});
it.each([personal, { ...project, allowedActions: [] }])(
  "rejects out-of-scope rows and counts",
  async (item) => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ ok: true, visibleSpaces, groups: [], items: [item], counts: { total: 1 } }),
    );
    await expect(
      getWorkOverview(new URLSearchParams("spaceId=team"), new AbortController().signal),
    ).rejects.toMatchObject({ status: 403 });
  },
);
