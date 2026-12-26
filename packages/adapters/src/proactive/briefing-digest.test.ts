import { expect, it } from "vitest";
import { turnOperationKind } from "../runs/turn/run-turn.js";
import { acpOneShot } from "../runtime/acp/acp-runtime.js";
import { briefingSlot, briefingText } from "./briefing-digest.js";

it("merges related rows under one heading without a model", () => {
  const text = briefingText(
    [
      { source: "stale_task", title: "A", summary: "progress" },
      { source: "mail_signal", title: "B", summary: "" },
      { source: "goal_cadence", title: "C", summary: "" },
    ],
    true,
  );
  expect(text).toBe("早报\n\n任务与目标\n• A，progress\n• C\n\n邮件与微盘\n• B");
});
it("keeps tool-enabled proactive ACP turns resumable just like answers", () => {
  expect(acpOneShot("proactive", 1)).toBe(false);
  expect(acpOneShot("proactive", 0)).toBe(true);
  expect(acpOneShot("retrieval", 1)).toBe(true);
  expect(acpOneShot("answer", 1)).toBe(false);
  expect(acpOneShot("subagent", 1)).toBe(false);
});
it("uses one attribution for runtime and streamed usage without changing manual retrieval", () => {
  expect(turnOperationKind({ trigger: "routine" })).toBe("proactive");
  expect(turnOperationKind({ trigger: "routine" }, "answer")).toBe("proactive");
  expect(turnOperationKind({ trigger: "user" })).toBe("answer");
  expect(turnOperationKind({ trigger: "user" }, "retrieval")).toBe("retrieval");
  expect(turnOperationKind({ trigger: "helper" })).toBe("subagent");
});

it("keeps one stable slot through restarts and switches to the latest due slot", () => {
  const at = (hours: number, minutes: number) => briefingSlot(hours * 60 + minutes, 510, 1110);
  expect(at(8, 29)).toBeNull();
  expect(at(8, 30)).toBe(510);
  expect(at(8, 31)).toBe(510);
  expect(at(18, 29)).toBe(510);
  expect(at(18, 30)).toBe(1110);
  expect(at(19, 1)).toBe(1110);
  expect(at(0, 0)).toBeNull();
});
