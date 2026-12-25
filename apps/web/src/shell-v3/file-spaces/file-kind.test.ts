import { expect, it } from "vitest";
import { fileKind, middleEllipsis } from "./file-kind";

it("maps common disk formats to distinct colored kinds", () => {
  expect(fileKind("纪要.torchdoc").id).toBe("torchdoc");
  expect(fileKind("纪要.torchdoc").color).toContain("emerald");
  expect(fileKind("合同.docx").color).toContain("blue");
  expect(fileKind("预算.xlsx").color).toContain("green");
  expect(fileKind("路演.pptx").color).toContain("orange");
  expect(fileKind("图纸.pdf").color).toContain("red");
  expect(fileKind("零件.glb").color).toContain("violet");
  expect(fileKind("平面.dwg").color).toContain("cyan");
  expect(fileKind("说明.md").color).toContain("indigo");
  expect(fileKind("打包.zip").color).toContain("amber");
  expect(fileKind("现场.png").color).toContain("pink");
});

it("keeps the suffix of long same-prefix names with middle ellipsis", () => {
  const a = "[QA-E2E-20261225]项目启动会议纪要-最终版.torchdoc";
  const b = "[QA-E2E-20261225]项目启动会议纪要-修订对照.pdf";
  expect(middleEllipsis(a)).toContain(".torchdoc");
  expect(middleEllipsis(b)).toContain(".pdf");
  expect(middleEllipsis(a)).not.toBe(middleEllipsis(b));
  expect(middleEllipsis("短名.md")).toBe("短名.md");
});
