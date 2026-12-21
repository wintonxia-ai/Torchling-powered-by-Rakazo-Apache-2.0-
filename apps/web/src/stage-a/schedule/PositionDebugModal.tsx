import type { DebugRecord } from "@rakazo/contracts/stage-a/dto";
import { DebugRecordSchema } from "@rakazo/contracts/stage-a/dto";
import { Button } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Notice } from "../../components/Notice";
import { TorchlingModal } from "../../components/TorchlingModal";
import { getDebug, useDebugAccess } from "./debug-session";

const reasons = {
  default: "默认主岗",
  professional: "专业匹配",
  composite: "综合任务",
  inFlight: "在途承接",
  single: "单岗",
  explicit: "明确指定",
  unknown: "未验证",
  none: "未激活",
};
const compression = {
  notRun: "未发生",
  versionChanged: "合法换版",
  same: "一致",
  different: "差异",
  unknown: "不可观测",
};
const basis = { provider: "厂商", tokenizer: "分词器", estimate: "估算" };
const ref = (r: NonNullable<DebugRecord["metrics"]["active"]>["primary"]) => `${r.id} v${r.rev}`;
export function PositionMetrics({ record }: { record: DebugRecord }) {
  const { metrics: m, persona: p } = record;
  const items = [
    [
      "当前生效岗位及版本",
      m.active ? [m.active.primary, ...m.active.additions].map(ref).join("、") : "未验证",
    ],
    ["岗位激活原因", reasons[m.activationReason]],
    ["岗位实际注入原文", m.injectedText ?? "未验证"],
    [
      "岗位占用 Token 数及依据",
      m.positionTokens ? (
        <>
          {m.positionTokens.value}
          <span className="ms-2 text-muted-foreground">{basis[m.positionTokens.basis]}</span>
        </>
      ) : (
        "未取得"
      ),
    ],
    ["岗位重复注入次数", m.duplicateCount ?? "未验证"],
    ["当前请求缓存命中 Token 数", m.cacheHitTokens ?? "未取得"],
    ["压缩前后岗位一致性", compression[m.compression]],
    [
      "使用在途任务锁定版本",
      (m.usedLockedVersion === null ? "未验证" : m.usedLockedVersion ? "是" : "否") +
        "，权限仍实时核验",
    ],
  ] as const;
  return (
    <>
      <header className="break-all text-label text-muted-foreground">
        <p>
          运行 runId　<code>{record.runId ?? "未留存"}</code>
        </p>
        <p>
          推理 inferenceId　<code>{record.inferenceId}</code>
        </p>
      </header>
      {record.missingPosition && <Notice tone="error">应有岗位缺失</Notice>}
      {record.observation === "blocked" && <Notice tone="error">已阻断，未发送</Notice>}
      {record.observation === "unverified" && <Notice tone="warning">内部请求未验证</Notice>}
      {record.reason && <p className="text-body-sm">{record.reason}</p>}
      {!p && <p className="text-body-sm text-muted-foreground">该历史记录未留存人格快照</p>}
      {p && (
        <section className="space-y-3 rounded-xl border p-4 text-body-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">人格与六维工作模式（Layer 1）</h3>
            <span className="text-muted-foreground">
              {p.layer1Injected ? "请求已发送" : "未核实发送"} · {p.injectedChars} 字
            </span>
          </div>
          <p>
            {p.name ?? "自定义人格"} · {p.modeName} v{p.modeRevision}
          </p>
          <dl className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {(
              [
                ["探索", p.dims.exploration],
                ["专注", p.dims.focus],
                ["行动", p.dims.action],
                ["求证", p.dims.verification],
                ["审慎", p.dims.caution],
                ["协作", p.dims.collaboration],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">
                  {value}
                  <span className="text-label text-muted-foreground"> / 100</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="break-all text-label text-muted-foreground">
            当轮快照摘要　<code>{p.digest}</code>
          </p>
        </section>
      )}
      <dl className="divide-y">
        {items.map(([name, value], i) => (
          <div className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr]" key={name}>
            <dt className="text-body-sm text-muted-foreground">{name}</dt>
            <dd className="whitespace-pre-wrap break-all text-body-sm">
              {i === 4 && Number(value) > 0 ? (
                <strong className="text-destructive">{value} 次，禁止发送</strong>
              ) : (
                value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
type Loc = Pick<DebugRecord, "turnId" | "replyId" | "entry"> & { spaceId?: string };
export function PositionDebugModal(props: Loc & { onClose: () => void }) {
  const generation = useDebugAccess();
  if (generation === null) return null;
  return (
    <Reader
      key={JSON.stringify([props.entry, props.turnId, props.replyId, props.spaceId, generation])}
      {...props}
    />
  );
}
function Reader({ replyId, turnId, entry, spaceId, onClose }: Loc & { onClose: () => void }) {
  const [items, setItems] = useState<{ id: string; ordinal: number }[]>([]);
  const [id, select] = useState("");
  const [record, setRecord] = useState<DebugRecord | null>(null);
  const [error, fail] = useState(false);
  const prefix = `/turns/${encodeURIComponent(turnId)}/inferences`;
  const suffix = `?${new URLSearchParams({ entry, replyId })}`;
  useEffect(() => {
    const ctrl = new AbortController();
    getDebug(prefix + suffix, ctrl.signal, spaceId)
      .then((rows) => {
        if (
          !Array.isArray(rows) ||
          !rows.length ||
          rows.some(
            (r) =>
              r?.replyId !== replyId ||
              r.turnId !== turnId ||
              typeof r.inferenceId !== "string" ||
              !Number.isSafeInteger(r.ordinal),
          )
        )
          throw Error("Wrong turn");
        setItems(rows.map((r) => ({ id: r.inferenceId, ordinal: r.ordinal })));
        select(rows[0].inferenceId);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [prefix, suffix, turnId, replyId, spaceId]);
  useEffect(() => {
    if (!id) return;
    const ctrl = new AbortController();
    getDebug(`${prefix}/${encodeURIComponent(id)}${suffix}`, ctrl.signal, spaceId)
      .then((value) => {
        const r = DebugRecordSchema.parse(value);
        if (
          r.replyId !== replyId ||
          r.turnId !== turnId ||
          r.entry !== entry ||
          r.inferenceId !== id ||
          !items.some((i) => i.id === id && i.ordinal === r.ordinal)
        )
          throw Error("Wrong inference");
        if (!ctrl.signal.aborted) setRecord(r);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          fail(true);
          setRecord(null);
          setItems([]);
          select("");
        }
      });
    return () => ctrl.abort();
  }, [prefix, id, entry, suffix, turnId, replyId, items, spaceId]);
  return (
    <TorchlingModal title="本轮调试快照" onClose={onClose} layout="reader" size="lg">
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap gap-1">
          {items.map((i) => (
            <Button
              key={i.id}
              aria-pressed={id === i.id}
              variant={id === i.id ? "default" : "outline"}
              onClick={() => {
                if (i.id !== id) {
                  setRecord(null);
                  select(i.id);
                }
              }}
            >
              请求 {i.ordinal}
            </Button>
          ))}
        </div>
        {error ? (
          <Notice tone="error">无法读取本轮记录，请核对权限。</Notice>
        ) : record && record.inferenceId === id ? (
          <PositionMetrics record={record} />
        ) : (
          <p role="status">正在核验本次请求…</p>
        )}
      </div>
    </TorchlingModal>
  );
}
