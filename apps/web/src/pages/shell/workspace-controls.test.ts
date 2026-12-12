import { expect, it } from "vitest";
import { workspaceControls } from "./workspace-controls";

it("keeps usage available without allowing empty enterprise spaces to open setup", () => {
  for (const canRename of [true, false]) {
    const access = workspaceControls([{id:"company", privateBotChats:true, canRename}], "company");
    expect(access.canStartOnboarding).toBe(false);
    expect(access.showsSection("usage")).toBe(true);
    expect(access.showsSection("models")).toBe(canRename);
  }
});
