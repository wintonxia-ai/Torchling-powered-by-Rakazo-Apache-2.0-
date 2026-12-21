import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useSave } from "../../../lib/query/query";
import { dispatchable } from "../../workflows/dispatchable";
import { getOptions, getWork, request } from "../tasks/api";
import type { Contract, Draft, Post, Receipt } from "./api";
import { ledger, postKey, useIntent, useRead, write } from "./api";
import { positive } from "./rows";

function draftText(draft: Draft) {
  try {
    const bytes = Uint8Array.from(atob(draft.content), (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
const names = {
  contractNo: "合同号",
  counterparty: "对方主体",
  subject: "标的",
  payment: "付款安排",
  amount: "金额（元）",
};
const blank: Contract = {
  type: "purchase",
  contractNo: "",
  counterparty: "",
  subject: "",
  payment: "",
  amount: "",
};
export function Drafts({
  ctx,
  canRecord,
  receipt,
}: {
  ctx: Post;
  canRecord: boolean;
  receipt: (text: string) => void;
}) {
  const list = useRead<{ drafts: Receipt[] }>(ctx, ledger(ctx.bot) + "?action=drafts");
  const [selected, pick] = useState("");
  const drafts = list.data?.drafts ?? [];
  const active = drafts.find((d) => d.entryId === selected) ?? drafts[0];
  if (list.error) return <p role="alert">{list.error.message}</p>;
  if (!active)
    return (
      <p className="text-muted-foreground">{list.isPending ? "正在读取草稿…" : "暂无待定稿文件"}</p>
    );
  return (
    <div className="min-w-0 space-y-3">
      {drafts.length > 1 ? (
        <OptionSelect
          aria-label="选择草稿"
          value={active.entryId}
          onValueChange={pick}
          options={drafts.map((d) => ({ value: d.entryId, label: d.fileName }))}
        />
      ) : (
        <strong className="break-all">{active.fileName}</strong>
      )}
      <DraftDetail
        key={active.entryId}
        ctx={ctx}
        id={active.entryId}
        canRecord={canRecord}
        receipt={receipt}
      />
    </div>
  );
}
function DraftDetail({
  ctx,
  id,
  canRecord,
  receipt,
}: {
  ctx: Post;
  id: string;
  canRecord: boolean;
  receipt: (text: string) => void;
}) {
  const detail = useRead<Draft>(
    ctx,
    ledger(ctx.bot) + "?" + new URLSearchParams({ action: "draft", draftId: id }),
  );
  const [form, change] = useState(blank);
  const [review, show] = useState(false);
  const [submitted, track] = useState("");
  const [locked, lock] = useState(false);
  const intent = useIntent();
  const draft = detail.data;
  const workId = draft?.workId || submitted;
  const work = useQuery({
    queryKey: [...postKey(ctx), "work", workId],
    enabled: !!workId,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) => getWork(workId, { spaceId: ctx.home, signal }),
  });
  const approved =
    !!workId && !work.error && !work.isFetching && work.data?.work.state === "approved";
  const canFinalize = canRecord && (!workId || approved) && !review && !locked;
  const finalize = useSave<Contract, Receipt>({
    save: async (values) => {
      if (!canFinalize || !positive(values.amount)) throw Error("请核对验收状态和合同金额。");
      const payload = { action: "finalize_draft" as const, draftId: id, ...values };
      return write(ledger(ctx.bot), { ...payload, idempotencyKey: intent(payload) });
    },
    failed: "定稿失败，请刷新后核对。",
    onSaved: (r) => {
      lock(true);
      receipt("已定稿 · " + r.draftName + " 已记入 " + r.fileName + " · 回执 " + r.entryId);
      void listRefresh();
    },
  });
  const refresh = useQueryClient();
  const listRefresh = () => refresh.invalidateQueries({ queryKey: postKey(ctx) });
  if (detail.error || draft?.entryId !== id)
    return <p role="status">{detail.error?.message ?? "正在读取草稿…"}</p>;
  const text = draftText(draft);
  if (text === null) return <p role="alert">无法安全预览这份草稿，请核对文本格式。</p>;
  const valid = positive(form.amount) && Object.values(form).every((v) => v.trim());
  return (
    <>
      <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 font-sans text-body-sm leading-relaxed">
        {text}
      </pre>
      {workId && (
        <div className="flex flex-wrap items-center gap-2">
          <strong>
            {approved
              ? "任务验收已通过"
              : work.data?.work.state === "returned"
                ? "任务已退回，验收通过后可定稿"
                : "验收通过后可定稿"}
          </strong>
          <Link
            className="text-link"
            to={"/w/tasks/list?" + new URLSearchParams({ workId, spaceId: ctx.home })}
          >
            查看验收任务
          </Link>
          <Button size="sm" variant="ghost" onClick={() => void work.refetch()}>
            刷新验收状态
          </Button>
          {work.error && <p role="alert">{work.error.message}</p>}
        </div>
      )}
      {!canRecord ? (
        <p>本岗未开放台账区，当前仅可预览。</p>
      ) : review && !workId ? (
        <Review
          ctx={ctx}
          id={id}
          cancel={() => show(false)}
          done={(work) => {
            track(work);
            show(false);
            void detail.refetch();
          }}
        />
      ) : (
        canFinalize && (
          <>
            <FieldGroup className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>合同类型</FieldLabel>
                <OptionSelect
                  aria-label="合同类型"
                  value={form.type}
                  options={[
                    { value: "purchase", label: "采购" },
                    { value: "sale", label: "销售" },
                  ]}
                  onValueChange={(type) =>
                    change({ ...form, type: type === "sale" ? "sale" : "purchase" })
                  }
                />
              </Field>
              {(Object.keys(names) as (keyof typeof names)[]).map((key) => (
                <Field key={key}>
                  <FieldLabel htmlFor={id + key}>{names[key]}</FieldLabel>
                  <Input
                    id={id + key}
                    inputMode={key === "amount" ? "decimal" : "text"}
                    maxLength={key === "payment" ? 500 : key === "amount" ? 17 : 160}
                    value={form[key]}
                    onChange={(e) => change({ ...form, [key]: e.target.value })}
                  />
                </Field>
              ))}
            </FieldGroup>
            {form.amount && !positive(form.amount) && (
              <p role="alert">请输入正金额，最多 14 位整数和 2 位小数。</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!valid || finalize.pending} onClick={() => finalize.run(form)}>
                {finalize.pending ? "正在锁定版本…" : "确认定稿并记入台账"}
              </Button>
              {!workId && (
                <Button variant="ghost" disabled={finalize.pending} onClick={() => show(true)}>
                  重大合同 · 转任务验收
                </Button>
              )}
            </div>
            {finalize.error && <p role="alert">{finalize.error.message}</p>}
          </>
        )
      )}
    </>
  );
}
function Review({
  ctx,
  id,
  cancel,
  done,
}: {
  ctx: Post;
  id: string;
  cancel: () => void;
  done: (id: string) => void;
}) {
  const options = useQuery({
    queryKey: [...postKey(ctx), "options"],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => getOptions(undefined, { spaceId: ctx.home, signal }),
  });
  const [leadBotId, lead] = useState(""),
    [reviewerId, reviewer] = useState(""),
    [criteria, edit] = useState("");
  const intent = useIntent();
  const choices = (rows: { name: string; id: string }[]) =>
    rows.map((r) => ({ label: r.name, value: r.id }));
  const data = options.data?.space.id === ctx.home ? options.data : undefined;
  const bots = dispatchable(data?.bots ?? []).filter((b) => b.id !== ctx.bot);
  const valid =
    bots.some((b) => b.id === leadBotId) &&
    data?.reviewers.some((r) => r.id === reviewerId) &&
    criteria.trim();
  const submit = useSave<void, { workId: string; replayed: boolean }>({
    save: async () => {
      if (!valid) throw Error("请核对验收安排。");
      const body = {
        botId: ctx.bot,
        draftId: id,
        leadBotId,
        reviewerId,
        criteria: criteria.trim(),
      };
      return request(
        "/contract-review",
        { method: "POST", body: JSON.stringify({ ...body, requestId: intent(body) }) },
        { spaceId: ctx.home },
      );
    },
    onSaved: (r) => done(r.workId),
    failed: "转验收失败，请核对工作空间。",
  });
  return (
    <div className="space-y-3">
      <p>重大合同 · 验收通过后可定稿</p>
      {options.error ? (
        <p role="alert">{options.error.message}</p>
      ) : options.isPending ? (
        <p>正在读取可指派同事和 Bot…</p>
      ) : !data?.reviewers.length || !bots.length ? (
        <p>暂无可指派的私人 Bot 或验收同事。</p>
      ) : (
        <>
          <OptionSelect
            aria-label="负责的私人 Bot"
            placeholder="选择私人 Bot"
            value={leadBotId || null}
            options={choices(bots)}
            onValueChange={lead}
          />
          <OptionSelect
            aria-label="验收同事"
            placeholder="选择验收同事"
            value={reviewerId || null}
            options={choices(data.reviewers)}
            onValueChange={reviewer}
          />
          <Textarea
            aria-label="验收标准"
            placeholder="填写交付要求和验收标准"
            value={criteria}
            maxLength={4000}
            onChange={(e) => edit(e.target.value)}
          />
          <Button disabled={!valid || submit.pending} onClick={() => submit.run()}>
            发起任务验收
          </Button>
        </>
      )}
      <Button variant="ghost" disabled={submit.pending} onClick={cancel}>
        取消
      </Button>
      {submit.error && <p role="alert">{submit.error.message}</p>}
    </div>
  );
}
