import { Button, FieldError, Input, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import { useEffect, useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useTorchlingConfirm } from "../../../components/TorchlingModal";
import { useSave } from "../../../lib/query/query";

type Spec = {
  active: boolean;
  id: string;
  title: string;
  version: number;
  data: Record<string, unknown> | null;
};
type Grant = {
  id: string;
  consumer: string;
  spec: string;
  name: string;
  reason: string;
  owner: string;
  state: string;
};
type Catalog = {
  manager?: boolean;
  specs: Spec[];
  consumers: { id: string; name: string }[];
  grants: Grant[];
};
const labels: Record<string, string> = {
  registered: "尚未申请",
  pending: "待审批",
  approved: "已授权",
  denied: "已拒绝",
  revoked: "已撤权",
};

export function BotSpecs({
  url,
  manager: legacy,
  space,
  initialSpec,
}: {
  url: string;
  manager?: boolean;
  space?: string;
  initialSpec?: string;
}) {
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const fieldId = useId();
  const [data, setData] = useState<Catalog | null>(null),
    [error, setError] = useState(""),
    [refresh, reload] = useState(0);
  const manager = data?.manager ?? (legacy === true && !space);
  const [selected, pick] = useState(initialSpec ?? ""),
    [consumer, choose] = useState(""),
    [reason, setReason] = useState("");
  const [draft, edit] = useState<{
    id?: string;
    version?: number;
    title: string;
    text: string;
    invalid?: boolean;
  } | null>(null);
  const [secret, setSecret] = useState("");

  const spec = selected ? data?.specs.find((s) => s.id === selected) : data?.specs[0];
  const bot = consumer || data?.consumers[0]?.id;
  const grants = data?.grants.filter((g) => g.spec === spec?.id) ?? [],
    mine = grants.find((g) => g.consumer === bot);
  useEffect(() => {
    const ac = new AbortController();
    void fetch(url, {
      cache: "no-store",
      signal: ac.signal,
      headers: space ? { "X-Rakazo-Space-Id": space } : undefined,
    })
      .then(async (r) => {
        if (!r.ok) throw Error("无法加载接口");
        const json = await r.json();
        if (!ac.signal.aborted) {
          setData(json);
          setError("");
        }
      })
      .catch((e) => {
        if (!ac.signal.aborted) {
          setData(null);
          setError(e.message);
        }
      });
    return () => ac.abort();
  }, [url, refresh, space]);
  const operation = useSave({
    save: async (body: Record<string, unknown>) => {
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(space ? { "X-Rakazo-Space-Id": space } : {}),
        },
        body: JSON.stringify(body),
      });
      if (r.status === 403) {
        setData(null);
        setSecret("");
        edit(null);
        reload((n) => n + 1);
        throw Error("无权管理此岗位接口");
      }
      const result = await r.json();
      if (!r.ok) throw Error(result.error ?? "操作失败");
      return result;
    },
    failed: "操作失败",
    onSaved(result, body) {
      if (result.token) setSecret(result.token);
      if (["publish", "withdraw", "reactivate"].includes(String(body.action))) {
        edit(null);
        pick(result.id);
      }
      reload((v) => v + 1);
    },
  });
  const busy = operation.pending;
  function submit(body: Record<string, unknown>) {
    setSecret("");
    setError("");
    operation.run(body);
  }
  return (
    <section aria-label="规范接口" className="mx-auto w-full max-w-3xl space-y-5 px-5 py-7">
      {confirmationModal}
      <header className="flex items-center justify-between gap-3">
        <div>
          <SectionHeading as="h2" variant="heading">
            规范接口
          </SectionHeading>
          <p className="mt-1 text-body-sm text-muted-foreground">
            此接口仅供其他 Bot 申请读取本岗位的结构化规范。企业统一规范由「组织 → 企业规范」管理。
          </p>
        </div>
        {manager && (
          <Button size="sm" onClick={() => edit({ title: "", text: "{}" })}>
            发布接口
          </Button>
        )}
      </header>
      {error && (
        <Notice tone="error">
          {error}{" "}
          <button type="button" className="underline" onClick={() => reload((v) => v + 1)}>
            刷新
          </button>
        </Notice>
      )}
      {draft && manager && (
        <form
          className="space-y-3 rounded-xl border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              const value = JSON.parse(draft.text);
              if (
                !value ||
                Array.isArray(value) ||
                typeof value !== "object" ||
                !Object.keys(value).length
              )
                throw Error();
              void submit({
                action: "publish",
                id: draft.id,
                version: draft.version,
                title: draft.title,
                data: value,
              });
            } catch {
              edit({ ...draft, invalid: true });
            }
          }}
        >
          <label htmlFor={`${fieldId}-title`} className="block text-body-sm">
            接口名称
            <Input
              id={`${fieldId}-title`}
              value={draft.title}
              maxLength={120}
              required
              onChange={(e) => edit({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="block text-body-sm">
            发布给获批 Bot 的规范（JSON）
            <textarea
              className="mt-1 block w-full rounded-lg border bg-background p-2 font-mono"
              rows={6}
              value={draft.text}
              required
              aria-invalid={draft.invalid}
              onChange={(e) => {
                edit({ ...draft, text: e.target.value, invalid: false });
              }}
            />
          </label>
          {draft.invalid && <FieldError>请填写非空的 JSON 对象</FieldError>}
          <div className="flex gap-2">
            <Button disabled={busy} type="submit">
              保存并发布
            </Button>
            <Button type="button" variant="outline" onClick={() => edit(null)}>
              取消
            </Button>
          </div>
        </form>
      )}
      {!data ? (
        <p>正在读取…</p>
      ) : !spec ? (
        <p className="rounded-xl border border-dashed p-6 text-muted-foreground">
          {selected ? "指定接口不存在或无权查看" : "暂无已发布的规范接口"}
        </p>
      ) : (
        <>
          <label htmlFor={`${fieldId}-spec`} className="block text-body-sm">
            已发布接口
            <OptionSelect
              id={`${fieldId}-spec`}
              aria-label="已发布接口"
              value={spec.id}
              onValueChange={(value) => {
                pick(value);
                setSecret("");
                edit(null);
              }}
              options={data.specs.map((s) => ({
                value: s.id,
                label: `${s.title} v${s.version}${s.active ? "" : "（已停用）"}`,
              }))}
              className="mt-1"
              disabled={busy}
            />
          </label>
          <div className="space-y-3 rounded-xl border p-4">
            <SectionHeading>
              {spec.title}
              <span className="ms-2 text-muted-foreground">v{spec.version}</span>
            </SectionHeading>
            <code className="block break-all text-caption">
              GET {location.origin}/api/v1/torchling/specs/{spec.id}
            </code>
            {manager && (
              <>
                <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-3 text-caption">
                  {JSON.stringify(spec.data, null, 2)}
                </pre>
                {!spec.active ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      submit({ action: "reactivate", id: spec.id, version: spec.version })
                    }
                  >
                    重新启用
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        edit({
                          id: spec.id,
                          version: spec.version,
                          title: spec.title,
                          text: JSON.stringify(spec.data, null, 2),
                        });
                      }}
                    >
                      更新版本
                    </Button>{" "}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        confirmAction(
                          "停用后，所有 Bot 都将无法读取此接口。",
                          () =>
                            void submit({ action: "withdraw", id: spec.id, version: spec.version }),
                        );
                      }}
                    >
                      停用接口
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
          {spec.active && (
            <div className="space-y-3 rounded-xl border p-4">
              <SectionHeading>为我的 Bot 申请</SectionHeading>
              {!bot ? (
                <p className="text-body-sm text-muted-foreground">当前没有可申请的 Bot。</p>
              ) : (
                <>
                  <OptionSelect
                    aria-label="调用 Bot"
                    value={bot}
                    onValueChange={(value) => {
                      choose(value);
                      setSecret("");
                    }}
                    options={data.consumers.map((b) => ({ value: b.id, label: b.name }))}
                    disabled={busy}
                  />
                  {mine && <span className="ml-2 text-body-sm">{labels[mine.state]}</span>}
                  {
                    <div className="space-y-2 text-body-sm">
                      <p>
                        Bot 可用专用密钥 POST 到上述地址的 /requests 路径，提交包含 reason 的
                        JSON。获批后用同一密钥 GET 该地址，两个请求都使用 Authorization: Bearer
                        请求头。
                      </p>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                          confirmAction(
                            "生成后，此 Bot 在该接口上的旧调用密钥将失效。",
                            () => void submit({ action: "credential", id: spec.id, consumer: bot }),
                          );
                        }}
                      >
                        生成调用密钥
                      </Button>
                      {secret && (
                        <label className="block">
                          本次显示的调用密钥
                          <input
                            readOnly
                            type="password"
                            value={secret}
                            className="ml-2 rounded border bg-background p-1"
                            onFocus={(e) => e.target.select()}
                          />
                        </label>
                      )}
                    </div>
                  }
                  {mine?.state !== "pending" && mine?.state !== "approved" && (
                    <>
                      <Input
                        aria-label="申请用途"
                        value={reason}
                        maxLength={500}
                        placeholder="这个 Bot 将在什么工作中使用规范？"
                        onChange={(e) => setReason(e.target.value)}
                      />
                      <Button
                        disabled={busy || !reason.trim()}
                        onClick={() =>
                          void submit({ action: "request", id: spec.id, consumer: bot, reason })
                        }
                      >
                        提交申请
                      </Button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {spec.active && manager && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <SectionHeading>访问审批</SectionHeading>
                <Button variant="ghost" size="sm" onClick={() => reload((v) => v + 1)}>
                  刷新申请
                </Button>
              </div>
              {!grants.some((g) => g.state !== "registered") && (
                <p className="text-body-sm text-muted-foreground">暂无申请</p>
              )}
              {grants
                .filter((g) => g.state !== "registered")
                .map((g) => (
                  <div key={g.id} className="rounded-xl border p-3">
                    <strong>{g.name}</strong>
                    <span className="ms-2 text-muted-foreground">{labels[g.state]}</span>
                    <p className="break-all text-caption text-muted-foreground">
                      负责人 {g.owner}
                      <span className="ms-2 text-muted-foreground">Bot ID {g.consumer}</span>
                    </p>
                    <p className="my-2 whitespace-pre-wrap text-body-sm">{g.reason}</p>
                    {(g.state === "pending"
                      ? ["approved", "denied"]
                      : g.state === "approved"
                        ? ["revoked"]
                        : []
                    ).map((s) => (
                      <Button
                        key={s}
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void submit({ action: "decide", grant: g.id, state: s })}
                      >
                        {s === "approved" ? "批准" : s === "denied" ? "拒绝" : "撤权"}
                      </Button>
                    ))}
                  </div>
                ))}
            </section>
          )}
        </>
      )}
    </section>
  );
}
