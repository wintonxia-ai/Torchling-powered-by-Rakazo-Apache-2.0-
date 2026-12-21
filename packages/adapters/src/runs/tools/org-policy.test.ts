import { describe, expect, it } from "vitest";
import { ruleAction } from "./org-policy.js";

const policy = {
  mode: "auto_review" as const,
  ask: ["移除"],
  never: ["read"],
  connectors: ["企业微盘"],
};
describe("organization approval rules", () => {
  it("honors explicit ask even for trusted connectors or run all", () => {
    expect(ruleAction(policy, ["移除"], "企业微盘")).toBe("ask");
    expect(ruleAction({ ...policy, mode: "run_all" }, ["READ", "移除"], "本地")).toBe("ask");
  });
  it("recognizes the space's high-risk operations without widening any allow rule", () => {
    const rules = {
      ...policy,
      mode: "run_all" as const,
      ask: ["删除空间文件", "跨组织外发", "修改线上配置"],
    };
    for (const tool of ["drive_delete_file", "send_email", "update_settings"])
      expect(ruleAction(rules, [tool], "企业微盘")).toBe("ask");
    expect(ruleAction(policy, [], "本地")).toBe("auto");
  });
  it("requires coverage for every tool in a batch", () => {
    expect(ruleAction(policy, ["READ"], "本地")).toBe("allow");
    expect(ruleAction(policy, ["read", "write"], "本地")).toBe("auto");
    expect(ruleAction(policy, ["write"], "企业微盘")).toBe("allow");
  });
});
