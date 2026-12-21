import { expect, test } from "@playwright/test";
import library from "../../api/src/routes/torchling-org/public-library/data.json";

test("public library shows the signed edition and previews all families without writing", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/org/studio") && request.method() === "POST") {
      const action = request.postDataJSON()?.action;
      if (["save", "saveV2", "derive", "deriveV2", "create", "applyV2"].includes(action))
        writes.push(action);
    }
  });
  for (const [family, items] of Object.entries(library.families)) {
    await page.goto("/w/org/" + family);
    const section = page.getByRole("region", { name: "平台公共模板库" });
    for (const item of items) {
      const name = "name" in item ? item.name : item.title;
      await section.getByRole("button", { name: "预览 " + name, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(
        "portrait" in item
          ? item.tag
          : "seats" in item
            ? item.nodes[4]!.handoff
            : "positioning" in item
              ? item.positioning
              : item.scope,
      );
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  }
  expect(writes).toEqual([]);
});
