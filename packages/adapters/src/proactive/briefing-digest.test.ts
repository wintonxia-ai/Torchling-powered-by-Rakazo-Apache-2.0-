import { expect, it } from "vitest";
import { turnOperationKind } from "../runs/turn/run-turn.js";
import { acpOneShot } from "../runtime/acp/acp-runtime.js";
import { briefingText } from "./briefing-digest.js";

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
