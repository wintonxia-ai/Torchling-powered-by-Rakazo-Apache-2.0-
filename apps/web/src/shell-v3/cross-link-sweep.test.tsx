// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

it("removes the listed cross-module jumps and keeps in-place overlays", () => {
  const organization = read("src/shell-v3/Organization.tsx");
  expect(organization).not.toContain("相关会议与决议");
  expect(organization).not.toContain("/w/tasks/meetings");

  expect(read("src/pages/torchling/SpaceModules.tsx")).not.toContain("/w/tasks/list");
  expect(read("src/shell-v3/Services.tsx")).not.toContain('to="/w/capability/workflows"');
  expect(read("src/pages/torchling/workflows/cross-org/CrossOrgWorkflowStudio.tsx")).not.toContain(
    "查看 AI 组织",
  );
  expect(read("src/pages/torchling/workflows/cross-org/xyflow/FlowCanvasXY.tsx")).not.toContain(
    "查看 AI 组织",
  );
  expect(read("src/pages/torchling/workflows/cross-org/InspectorDrawer.tsx")).not.toContain(
    "查看 AI 组织",
  );
  expect(read("src/pages/torchling/meetings/AiMeetingCenter.tsx")).toContain(
    "暂无匹配的会议，可在工作台对话中发起或等待会议同步",
  );
  expect(read("src/pages/torchling/meetings/AiMeetingCenter.tsx")).not.toContain(
    "前往工作台，从对话发起会议",
  );
  expect(read("src/pages/torchling/meetings/MeetingPreFlightCard.tsx")).toContain(
    "当前对话可用参会人不足 2 位，请先在具备多成员的空间或组织中发起",
  );
  expect(read("src/pages/torchling/meetings/MeetingPreFlightCard.tsx")).not.toContain(
    "切换对话来源",
  );
  expect(read("src/pages/torchling/connected/EventEditor.tsx")).not.toContain("决议与评审");
  expect(read("src/pages/torchling/live-meetings/HistoryLiveMeetingsTab.tsx")).not.toContain(
    "打开决议台账",
  );
  expect(read("src/pages/torchling/ProjectAdmin.tsx")).not.toContain("/governance/workspaces");
  expect(read("src/pages/space/Board.tsx")).not.toContain("/w/tasks/goals");
  expect(read("src/pages/torchling/account/SettingsPanel.tsx")).not.toContain("reloadDocument");
  expect(read("src/pages/torchling/account/SettingsPanel.tsx")).toContain(
    'navigate("/w/manage/members")',
  );
  expect(read("src/pages/torchling/connected/ConnectedPage.tsx")).toContain("前往应用中心配置");
  expect(read("src/shell-v3/OrganizationStructure.tsx")).toContain("org-project-admin-modal");
  expect(read("src/shell-v3/OrganizationStructure.tsx")).toContain("useKeepAliveActive");
  expect(read("src/pages/torchling/tasks/wave5/WorkScopeBar.tsx")).toContain(
    "当前没有可选择的对话",
  );
  expect(read("src/pages/shell/chat/chat-header.tsx")).not.toContain("routines-trigger");
  expect(read("src/shell-v3/workbench/BotRoutineCard.tsx")).not.toContain(
    "workbench-routine-create",
  );
  expect(read("src/shell-v3/workbench/read-only-details.tsx")).toContain("管理");
});
