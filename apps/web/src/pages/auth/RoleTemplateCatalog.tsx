import { useQuery } from "@tanstack/react-query";
import data from "../../../../api/src/routes/torchling-org/public-library/data.json";
import { useQueryUserId } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { authorizedList } from "../../shell-v3/navigation-cache";
import { useWorkspaceHome } from "../../shell-v3/workspace-context";
import type { Job, Library } from "../torchling/org/studio";
import { studio } from "../torchling/org/studio";

type RoleEntry = {
  role: Job;
  pack?: string;
};

function isJobPayload(payload: unknown): payload is Job {
  return (
    !!payload &&
    typeof payload === "object" &&
    "positioning" in payload &&
    "responsibilities" in payload &&
    "boundaries" in payload &&
    "acceptanceCriteria" in payload
  );
}

const fallbackRoles: RoleEntry[] = data.families["role-templates"].map((role) => ({ role }));

export function RoleTemplateCatalog({ expanded = false }: { expanded?: boolean } = {}) {
  const uid = useQueryUserId();
  const home = useWorkspaceHome();
  const space = home ?? selectedSpaceId() ?? "";
  const library = useQuery({
    queryKey: ["org-studio", uid, space, "catalog", data.edition],
    enabled: Boolean(space),
    queryFn: ({ signal }) => studio<Library>(space, { action: "catalogV2" }, signal),
    ...authorizedList,
  });

  const dynamicRoles: RoleEntry[] = (library.data?.platform ?? [])
    .filter((item) => item.family === "role-templates" && isJobPayload(item.payload))
    .map((item) => ({ role: item.payload as Job, pack: item.pack }));
  const roles = dynamicRoles.length > 0 ? dynamicRoles : fallbackRoles;
  const edition = library.data?.edition || data.edition;

  return (
    <details open={expanded || undefined} className="mb-4 rounded-xl bg-card p-3">
      <summary className="cursor-pointer font-medium">
        {expanded ? "内置岗位" : "岗位模板库"}
        <span className="ms-2 text-label text-muted-foreground">{edition}</span>
      </summary>
      <div className="mt-2 divide-y divide-border">
        {roles.map(({ role, pack }) => (
          <details key={role.id} className="py-2">
            <summary className="cursor-pointer text-body-sm">
              {role.name}
              <span className="ms-2 text-label text-muted-foreground">{role.id}</span>
              {pack && <span className="ms-2 text-label text-muted-foreground">· {pack}</span>}
            </summary>
            <dl className="mt-2 space-y-2 text-body-sm">
              {[
                ["岗位定位", role.positioning],
                ["核心职责", role.responsibilities],
                ["边界与禁区", role.boundaries],
                ["交付与验收标准", role.acceptanceCriteria],
                [
                  "必备技能索引",
                  "暂无已装备技能。推荐，未装备　" +
                    role.recommendedSkillIds
                      .map((k) => Reflect.get(data.skillNames, k) ?? k)
                      .join("、"),
                ],
                ["负责人补充口径", role.supplement || "无补充说明"],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="text-muted-foreground">
                    {Array.isArray(value) ? (
                      <ul className="list-disc ps-5">
                        {value.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </div>
    </details>
  );
}
