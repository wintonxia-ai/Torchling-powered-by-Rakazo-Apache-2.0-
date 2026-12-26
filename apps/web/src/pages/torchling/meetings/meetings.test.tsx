import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { navigation, tasks, workspaceRoute } from "../../../shell-v3/registry";
import { AiMeetingRoom } from "./AiMeetingRoom";
import type { Detail } from "./client";
import { estimate } from "./client";

vi.mock("../../../lib/query/query", () => ({ useSave: () => ({ pending: false }) }));
vi.mock("../../../stage-a/live/transport", () => ({ useLiveRefresh: () => {} }));
it("keeps nine primary destinations and a deep room route", () => {
  expect(navigation).toHaveLength(9);
  expect(workspaceRoute("/w/live-meetings/demo", new URLSearchParams())).toBe("live-meetings/demo");
  expect(tasks[3]).toEqual(["meetings", "决议与评审"]);
  expect(workspaceRoute("/w/tasks/meetings/demo", new URLSearchParams())).toBe(
    "tasks/meetings/demo",
  );
});
it("A01 never displays an unknown estimate as zero", () => {
  expect(estimate(null)).toBe("暂无估算");
  expect(estimate(0)).toBe("暂无估算");
});
function room(role: string) {
  const data = {
    meeting: {
      meeting_id: "id",
      template_kind: "expert_panel",
      status: "running",
      current_round: 1,
      unsealed_round: 0,
      max_rounds: 2,
      host_user_id: "host",
      decision_owner_user_id: "owner",
      spent_cost_micros: "0",
      max_cost_micros: "10",
    },
    participants: [
      { name: "成员", participant_id: "owner", participant_kind: "user", role, status: "invited" },
      {
        name: "专家",
        participant_id: "b",
        participant_kind: "bot",
        role: "expert",
        status: "submitted",
      },
    ],
    entries: [],
    evidenceSummary: [],
    decisions: [],
  } as unknown as Detail;
  return renderToStaticMarkup(
    <MemoryRouter>
      <AiMeetingRoom
        scope={{ uid: "owner", space: "s" }}
        data={data}
        back="/w/tasks/meetings"
        refresh={() => {}}
        ledger={null}
      />
    </MemoryRouter>,
  );
}
it("A05 designated human can intervene and end a running meeting", () => {
  const text = room("expert");
  expect(text).toContain("提交发言");
  expect(text).toContain("结束会议");
});
it("A09 observers see only sealed progress and no writing controls", () => {
  const text = room("observer");
  expect(text).toContain("独立封存中");
  expect(text).not.toContain("提交发言");
  expect(text).not.toContain("结束会议");
});
