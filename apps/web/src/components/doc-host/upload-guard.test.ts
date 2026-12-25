import { expect, it } from "vitest";
import { blockedUploadName } from "./upload-guard";

it("blocks html script and executable names while keeping svg preview files", () => {
  for (const name of ["page.html", "NOTE.HTM", "app.xhtml", "setup.exe", "run.js"])
    expect(blockedUploadName(name)).toBe(true);
  for (const name of ["图.svg", "photo.SVG", "纪要.md", "plan.docx", "sheet.xlsx"])
    expect(blockedUploadName(name)).toBe(false);
});
