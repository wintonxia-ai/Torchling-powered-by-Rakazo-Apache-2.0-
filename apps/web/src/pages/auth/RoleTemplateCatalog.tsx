import catalog from "../../../../../yansheng/governance/role-templates.v1.json";

export function RoleTemplateCatalog({expanded = false}: {expanded?:boolean} = {}) {
  return (
    <details open={expanded || undefined} className="mb-4 rounded-xl border border-border p-3">
      <summary className="cursor-pointer font-medium">岗位模板库 · {catalog.version}</summary>
      <div className="mt-2 divide-y divide-border">
        {catalog.roles.map(role => (
          <details key={role.id} className="py-2">
            <summary className="cursor-pointer text-sm">{role.name} · {role.id}</summary>
            <dl className="mt-2 space-y-2 text-sm">
              {[
                ["岗位定位", role.description], ["岗位目标", role.objective],
                ["主要职责", role.responsibilities], ["决策边界", role.boundaries],
                ["交付成果", role.deliverables], ["质量标准", role.quality],
                ["推荐 Skill", role.skills], ["岗位模式", role.lifecycle],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="text-muted-foreground">
                    {Array.isArray(value)
                      ? <ul className="list-disc ps-5">{value.map(item => <li key={item}>{item}</li>)}</ul>
                      : value}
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
