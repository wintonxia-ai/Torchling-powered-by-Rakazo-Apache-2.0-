import { useLingui } from "@lingui/react/macro";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@rakazo/ui-web";
import { Identity } from "../ConversationPanel";
import { holderKindLabel } from "./model";
import type { OrgRole } from "./types";

export function OrgRolePane({
  role,
  onOpenPersona,
}: {
  role: OrgRole | null;
  onOpenPersona?: (memberId: string) => void;
}) {
  const { t } = useLingui();
  if (!role) {
    return (
      <p role="status" className="p-4 text-body-sm text-muted-foreground">
        {t`选择左侧岗位查看职责与任职。`}
      </p>
    );
  }
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{t`岗位职责`}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="flex flex-col">
            <Field label={t`职责`}>{role.duty}</Field>
            <Field label={t`要求`}>{role.requirement}</Field>
            <Field label={t`所属`}>{role.orgLabel}</Field>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t`当前任职`}</CardTitle>
        </CardHeader>
        <CardContent>
          {role.holder ? (
            <div className="flex items-center gap-3">
              <Identity name={role.holder.name} bot={role.holder.kind === "bot"} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body font-medium">{role.holder.name}</p>
                <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
                  <Badge variant={role.holder.kind === "bot" ? "violet" : "sky"}>
                    {holderKindLabel(role.holder.kind, role.holder.main)}
                  </Badge>
                  <span className="truncate">{role.holder.roleLabel}</span>
                </p>
              </div>
              {onOpenPersona ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenPersona(role.holder!.id)}
                >
                  {t`Bot 档案`}
                </Button>
              ) : null}
            </div>
          ) : (
            <p role="status" className="text-body-sm text-muted-foreground">
              {t`该岗位暂无任职。`}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex gap-3 border-b border-border py-2.5 last:border-b-0">
      <dt className="w-22 shrink-0 text-body-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 text-body-sm">{children}</dd>
    </div>
  );
}
