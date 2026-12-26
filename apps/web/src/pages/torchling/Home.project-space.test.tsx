// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { Directory } from "../../shell-v3/directory";
import { TorchlingHome } from "./Home";

const workspace = vi.hoisted(() => ({
  route: "workbench",
  activeSpaceId: "home" as string | null,
  debugView: false,
  data: {
    uid: "yi",
    admin: false,
    people: [],
    bots: [{ id: "main", name: "主助手", isMain: true }],
    publicBots: [],
    spaces: [
      { id: "home", kind: "private", name: "私人空间" },
      { id: "qa-proj", kind: "project", name: "[QA-PROJ] 储能交付" },
    ],
  } as Directory,
}));

vi.mock("../../shell-v3/workspace-context", () => ({
  useWorkspace: () => workspace,
}));
vi.mock("../../shell-v3/KeepAliveHost", () => ({
  useKeepAliveTakeover: () => false,
}));
vi.mock("../../shell-v3/workbench/desk", () => ({
  Workbench: () => <p>项目助手工作台</p>,
}));
vi.mock("../../pages/Shell", () => ({
  ShellPage: () => <p>项目助手工作台</p>,
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="path">{location.pathname}</output>;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  workspace.route = "workbench";
  workspace.activeSpaceId = "home";
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <LocationProbe />
        <Routes>
          <Route path="/w/spaces" element={<TorchlingHome />} />
          <Route path="/torchling/spaces" element={<TorchlingHome />} />
          <Route path="/w/space/all" element={<p>全部空间</p>} />
          <Route path="/w/workbench" element={<TorchlingHome />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

it("redirects /w/spaces to /w/space/all", async () => {
  workspace.route = "messages";
  await open("/w/spaces");
  expect(host.querySelector('[data-testid="path"]')?.textContent).toBe("/w/space/all");
  expect(host.textContent).toContain("全部空间");
});

it("opens a legal projectBot workbench session", async () => {
  workspace.route = "workbench";
  workspace.activeSpaceId = "qa-proj";
  await open("/w/workbench?projectBot=proj-1&spaceId=qa-proj");
  expect(host.textContent).toContain("项目助手工作台");
  expect(host.textContent).not.toContain("当前工作台无法打开该会话");
});
