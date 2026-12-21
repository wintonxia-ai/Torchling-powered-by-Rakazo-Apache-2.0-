import "./portal.css";
import { useLingui } from "@lingui/react/macro";
import { Button, Card, CardContent, SectionHeading } from "@rakazo/ui-web";
import { denyContent } from "./model";
import type { DenyReason } from "./types";

export function CustomerAccessDenied({
  reason,
  onBack,
}: {
  reason: DenyReason;
  onBack?: () => void;
}) {
  const { t } = useLingui();
  const { title, body, sub } = denyContent(reason);
  return (
    <section
      aria-label={t`客户通道拒绝`}
      data-theme="light"
      className="torchling-customer-portal min-w-0 flex-1 overflow-y-auto"
    >
      <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
        <Card>
          <CardContent className="space-y-3">
            <SectionHeading as="h2" variant="heading">
              {title}
            </SectionHeading>
            <p className="text-body text-muted-foreground">{body}</p>
            <p className="text-body-sm text-muted-foreground">{sub}</p>
            <Button onClick={() => onBack?.()} disabled={!onBack}>
              {t`返回客户会话`}
            </Button>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
