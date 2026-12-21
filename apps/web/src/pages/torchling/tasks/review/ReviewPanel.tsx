import { useLingui } from "@lingui/react/macro";
import { Badge, Button } from "@rakazo/ui-web";
import { Notice } from "../../../../components/Notice";
import type { ExecState, Ref } from "../types";

export function ReviewIdentityRows({
  submitter,
  submitterKind,
  delegatedBy,
  me,
  reviewer,
  reviewerActive,
}: {
  submitter: Ref | null;
  submitterKind: "human" | "bot" | null;
  delegatedBy: Ref | null;
  me: Ref;
  reviewer: Ref;
  reviewerActive: boolean;
}) {
  const { t } = useLingui();
  return (
    <dl className="my-4 grid gap-3 text-body-sm md:grid-cols-3 [&>div]:min-w-0 [&>div]:flex-col [&>div]:rounded-xl [&>div]:border [&>div]:bg-muted/50 [&>div]:p-3 [&_dt]:text-label [&_dd]:font-semibold">
      <div className="flex gap-2">
        <dt className="w-28 shrink-0 text-muted-foreground">{t`本批提交人`}</dt>
        <dd>
          {submitter ? (
            <>
              {submitter.name}
              {submitterKind === "bot" && delegatedBy ? (
                <span className="text-muted-foreground">
                  {t`（Bot 代交，发起人 ${delegatedBy.name}）`}
                </span>
              ) : submitterKind === "bot" ? (
                <span className="text-muted-foreground">{t`（Bot 代交）`}</span>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">{t`尚未提交`}</span>
          )}
        </dd>
      </div>
      <div className="flex gap-2">
        <dt className="w-28 shrink-0 text-muted-foreground">{t`当前账号`}</dt>
        <dd>{me.name}</dd>
      </div>
      <div className="flex gap-2">
        <dt className="w-28 shrink-0 text-muted-foreground">{t`当前指定验收人`}</dt>
        <dd className="text-tone-jade">
          {reviewer.name}
          {!reviewerActive && (
            <span className="text-caption text-muted-foreground">{t`（已失权）`}</span>
          )}
        </dd>
      </div>
    </dl>
  );
}

export function DecisionButtons({
  me,
  reviewer,
  canReview,
  pendingReview,
  hasDelivery,
  execState,
  busy,
  reason,
  onRefresh,
  onApprove,
  onReturn,
}: {
  me: Ref;
  reviewer: Ref;
  canReview: boolean;
  pendingReview: boolean;
  hasDelivery: boolean;
  execState: ExecState | null | undefined;
  busy: boolean;
  reason: string;
  onRefresh: () => void;
  onApprove: () => void;
  onReturn: () => void;
}) {
  const { t } = useLingui();
  const isAssignee = me.id === reviewer.id;
  const failureBlock = execState === "failed";
  const conflictBlock = execState === "conflict";
  const blocked = failureBlock || conflictBlock;
  const disabled = busy || !isAssignee || blocked || !canReview || !pendingReview || !hasDelivery;

  let blockNotice: string | null = null;
  if (failureBlock) {
    blockNotice = t`执行失败未恢复，不能批准或驳回。`;
  } else if (conflictBlock) {
    blockNotice = t`交付冲突未清除，不能批准或驳回。`;
  }

  const disabledReason = !isAssignee
    ? t`当前账号不是本批指定验收人`
    : !canReview
      ? t`当前账号无验收权限`
      : !hasDelivery
        ? t`当前没有待验收批次`
        : null;

  return (
    <div className="mt-3">
      {blockNotice && (
        <Notice tone="warning" className="mb-2">
          {blockNotice}
          <Button
            size="sm"
            variant="text"
            disabled={busy}
            onClick={onRefresh}
          >{t`重新读取`}</Button>
        </Notice>
      )}
      {(!blockNotice || !isAssignee) && disabledReason && pendingReview && (
        <p className="mb-3 rounded-lg bg-tone-sky/10 p-3 text-body-sm text-muted-foreground">
          {disabledReason}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!disabled && <Badge variant="jade">可验收</Badge>}
        <Button size="sm" disabled={disabled} onClick={onApprove}>
          {t`验收通过`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || !reason.trim()}
          onClick={onReturn}
        >
          {t`驳回并退回`}
        </Button>
      </div>
    </div>
  );
}
