// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { publisherLabel } from "./ApplyTemplate";
import { PublicTemplateDetail } from "./PublicTemplateDetail";
import { publishedLibrary as data } from "./studio";

it("shows the current publisher and ignores a stale session", () => {
  expect(publisherLabel("uid", { id: "uid", name: "  管理员 " })).toBe("管理员");
  expect(publisherLabel("uid", { id: "uid", name: " ", email: "mail" })).toBe("mail");
  expect(publisherLabel("uid", { id: "other", name: "其他用户" })).toBe("uid");
});
it("renders every style and six-field role, distinguishing suggestions from live skills", () => {
  const f = data.families;
  for (const style of f["bot-templates"]) {
    const html = renderToStaticMarkup(<PublicTemplateDetail payload={style} />);
    for (const label of [style.tag, style.portrait, ...Object.keys(style.modes)])
      expect(html).toContain(label);
  }
  expect(f["role-templates"]).toHaveLength(10);
  for (const role of f["role-templates"]) {
    const html = renderToStaticMarkup(<PublicTemplateDetail payload={role} />);
    for (const label of [
      "岗位定位",
      "核心职责",
      "边界与禁区",
      "交付与验收标准",
      "必备技能索引",
      "负责人补充口径",
      role.positioning,
      role.supplement,
      ...role.responsibilities,
      ...role.boundaries,
      ...role.acceptanceCriteria,
      "暂无已装备技能",
      "推荐，未装备",
    ])
      expect(html).toContain(label);
  }
});
it("shows the full charter, every handoff and both draft standards", () => {
  const f = data.families;
  for (const team of f["ai-org-templates"]) {
    const members = team.seats.map((s) => ({
      position: f["role-templates"].find((j) => j.id === s.positionId)!,
      personality: f["bot-templates"].find((p) => p.id === s.personaId)!,
      revision: 1,
    }));
    const html = renderToStaticMarkup(<PublicTemplateDetail payload={{ ...team, members }} />);
    expect(html).toContain(team.charter);
    for (const seat of team.seats)
      if ("displayName" in seat && seat.displayName) expect(html).toContain(seat.displayName);
    for (const node of team.nodes) expect(html).toContain(node.handoff);
  }
  for (const norm of f.norms)
    expect(renderToStaticMarkup(<PublicTemplateDetail payload={norm} />)).toContain(norm.content);
});

it.each(data.families.norms)("$id 仅未命中时提醒先保存草案", (norm) => {
  const html = (matched?: boolean) =>
    renderToStaticMarkup(<PublicTemplateDetail payload={norm} reviewRuleMatched={matched} />);
  const notice = "发布后，下一轮对话将使用本规范。自动审查尚未匹配专用规则。";
  expect(html(false)).toContain(notice);
  expect(html(true)).not.toContain(notice);
  expect(html()).not.toContain(notice);
});
