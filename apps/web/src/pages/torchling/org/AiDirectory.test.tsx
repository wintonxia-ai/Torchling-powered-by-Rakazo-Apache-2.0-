// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { NormFallback } from "./CurrentNorm";
import type { Instance, Publication } from "./studio";
import { roleName } from "./studio";

const blank: Instance = {
  id: "notes",
  kind: "private",
  name: "助手",
  color: "",
  main: false,
  space: "home",
  edit: true,
  team: null,
  pending: false,
  roles: [],
  positionRevision: 0,
  subject: null,
};
it("distinguishes a personal assistant, general assistance and confirmed positions", () => {
  expect(roleName(blank)).toBe("通用协助");
  expect(roleName({ ...blank, main: true })).toBe("主 Bot · 私人主助手");
  expect(roleName({ ...blank, roles: ["ROLE-003"] })).not.toBe("通用协助");
  expect(roleName({ ...blank, kind: "public" })).toBe("公共服务岗");
  expect(roleName({ ...blank, kind: "project" })).toBe("项目服务岗");
});
it("uses active appointment names even for a read-only visitor", () => {
  for (const kind of ["project", "public"] as const)
    expect(
      roleName({
        ...blank,
        kind,
        edit: false,
        roles: ["position/fixture"],
        roleNames: ["交付协调员"],
      }),
    ).toContain("交付协调员");
});
it("distinguishes a hidden role from a confirmed empty seat and a pending assignment", () => {
  expect(roleName({ ...blank, edit: false })).toBe("岗位未公开");
  const seat = { ...blank, kind: "team", team: "org" } as const;
  expect(roleName(seat)).toBe("待配置岗位");
  expect(roleName({ ...seat, edit: false })).toBe("岗位未公开");
  expect(roleName({ ...seat, pending: true })).toBe("待负责人确认");
});
it("only describes the system preset as active for verified empty management data", () => {
  const rendered = (publication: Publication | null | undefined, management: boolean) =>
    renderToStaticMarkup(<NormFallback publication={publication} management={management} />);
  expect(rendered(null, true)).toContain("默认通用底线 v1.0（已生效·系统预设）");
  expect(rendered(null, false)).not.toContain("已生效");
  expect(rendered(undefined, true)).not.toContain("已生效");
  expect(rendered({ enabled: false } as Publication, true)).toContain("已停用");
});
