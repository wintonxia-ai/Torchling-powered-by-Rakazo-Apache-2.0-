import { Badge, Button, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useState } from "react";
import catalog from "../../../../../api/src/routes/torchling-org/public-library/data.json";
import { PositionFields } from "./PublicTemplateDetail";

// These are navigation shortcuts into the bundled edition, not appointment or grant scopes.
const topics = [
  ["全部", []],
  ["产品与工程", ["J01", "J02", "J03", "J04"]],
  ["内容与增长", ["J05", "J06"]],
  ["经营与交付", ["J07", "J08", "J09", "J10"]],
] as const;
export function RoleFilters({ children, creating }: { children: ReactNode; creating: boolean }) {
  const [topic, choose] = useState("全部");
  const ids: readonly string[] = topics.find(([title]) => title === topic)?.[1] ?? [];
  return (
    <>
      {!creating && (
        <section
          aria-label="岗位模板分类"
          className="flex shrink-0 flex-wrap items-center gap-1 px-5 pt-4"
        >
          {topics.map(([title]) => (
            <Button
              key={title}
              variant="ghost"
              size="sm"
              className="rounded-full aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade"
              aria-pressed={topic === title}
              onClick={() => choose(title)}
            >
              {title}
            </Button>
          ))}
          {ids.length > 0 && (
            <span className="ms-3 text-label text-muted-foreground">
              内置岗位 {catalog.edition}
            </span>
          )}
        </section>
      )}
      <div className={ids.length && !creating ? "hidden" : "contents"}>{children}</div>
      {!!ids.length && !creating && (
        <div className="grid gap-4 overflow-y-auto p-5 lg:grid-cols-2">
          {catalog.families["role-templates"]
            .filter((role) => ids.includes(role.id))
            .map((role) => (
              <article
                key={role.id}
                className="torch-card-elevated space-y-3 rounded-xl p-5 text-body-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <SectionHeading variant="title">{role.name}</SectionHeading>
                  <Badge variant="violet">{topic}</Badge>
                </div>
                <p>{role.positioning}</p>
                <details>
                  <summary className="cursor-pointer text-tone-jade">查看六栏岗位说明</summary>
                  <PositionFields job={role} />
                </details>
              </article>
            ))}
        </div>
      )}
    </>
  );
}
