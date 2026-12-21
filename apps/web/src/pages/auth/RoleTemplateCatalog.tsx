import data from "../../../../api/src/routes/torchling-org/public-library/data.json";

export function RoleTemplateCatalog({ expanded = false }: { expanded?: boolean } = {}) {
  return (
    <details open={expanded || undefined} className="mb-4 rounded-xl bg-card p-3">
      <summary className="cursor-pointer font-medium">
        {expanded ? "内置岗位" : "岗位模板库"}
        <span className="ms-2 text-label text-muted-foreground">{data.edition}</span>
      </summary>
      <div className="mt-2 divide-y divide-border">
        {data.families["role-templates"].map((role) => (
          <details key={role.id} className="py-2">
            <summary className="cursor-pointer text-body-sm">
              {role.name}
              <span className="ms-2 text-label text-muted-foreground">{role.id}</span>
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
                    role.recommendedSkillIds.map((k) => Reflect.get(data.skillNames, k)).join("、"),
                ],
                ["负责人补充口径", role.supplement],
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
