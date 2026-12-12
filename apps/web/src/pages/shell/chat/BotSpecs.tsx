import { useEffect, useState } from "react";
import { Button, Input } from "@rakazo/ui-web";
type Spec = { id: string; title: string; version: number; data: Record<string, unknown> | null };
type Grant = {
  id: string;
  consumer: string;
  spec: string;
  name: string;
  reason: string;
  owner: string;
  state: string;
};
type Catalog = { specs: Spec[]; consumers: { id: string; name: string }[]; grants: Grant[] };
const labels: Record<string, string> = {
  registered: "尚未申请",
  pending: "待审批",
  approved: "已授权",
  denied: "已拒绝",
  revoked: "已撤权",
};

export function BotSpecs({ url, manager }: { url: string; manager: boolean }) {
  const [data, setData] = useState<Catalog | null>(null),
    [error, setError] = useState(""),
    [refresh, reload] = useState(0);
  const [selected, pick] = useState(""),
    [consumer, choose] = useState(""),
    [reason, setReason] = useState("");
  const [draft, edit] = useState<{
    id?: string;
    version?: number;
    title: string;
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [secret, setSecret] = useState("");
  const spec = data?.specs.find((s) => s.id === selected) ?? data?.specs[0];
  const bot = consumer || data?.consumers[0]?.id;
  const grants = data?.grants.filter((g) => g.spec === spec?.id) ?? [],
    mine = grants.find((g) => g.consumer === bot);
  useEffect(() => {
    const ac = new AbortController();
    void fetch(url, { cache: "no-store", signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw Error("无法加载接口");
        const json = await r.json();
        if (!ac.signal.aborted) setData(json);
      })
      .catch((e) => {
        if (!ac.signal.aborted) {
          setData(null);
          setError(e.message);
        }
      });
    return () => ac.abort();
  }, [url, refresh]);
  async function submit(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setSecret("");
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error ?? "操作失败");
      if (result.token) setSecret(result.token);
      if (body.action === "publish") {
        edit(null);
        pick(result.id);
      }
      reload((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="规范接口" className="mx-auto w-full max-w-3xl space-y-5 px-5 py-7">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">规范接口</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            其他 Bot 可以申请读取这个岗位发布的结构化规范。
          </p>
        </div>
        {manager && (
          <Button size="sm" onClick={() => edit({ title: "", text: "{}" })}>
            发布接口
          </Button>
        )}
      </header>
      {error && (
        <p role="alert" className="text-sm">
          {error}{" "}
          <button className="underline" onClick={() => reload((v) => v + 1)}>
            刷新
          </button>
        </p>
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
              setError("请填写非空的 JSON 对象");
            }
          }}
        >
          <label className="block text-sm">
            接口名称
            <Input
              value={draft.title}
              maxLength={120}
              required
              onChange={(e) => edit({ ...draft, title: e.target.value })}
            />
          </label>
          <label className="block text-sm">
            发布给获批 Bot 的规范（JSON）
            <textarea
              className="mt-1 block w-full rounded-lg border bg-background p-2 font-mono"
              rows={6}
              value={draft.text}
              required
              onChange={(e) => edit({ ...draft, text: e.target.value })}
            />
          </label>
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
          暂无已发布的规范接口
        </p>
      ) : (
        <>
          <label className="block text-sm">
            已发布接口
            <select
              aria-label="已发布接口"
              className="mt-1 block w-full rounded-lg border bg-background p-2"
              value={spec.id}
              onChange={(e) => {
                pick(e.target.value);
                setSecret("");
                edit(null);
              }}
            >
              {data.specs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} · v{s.version}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-3 rounded-xl border p-4">
            <h3 className="font-semibold">
              {spec.title} · v{spec.version}
            </h3>
            <code className="block break-all text-xs">
              GET {location.origin}/api/v1/torchling/specs/{spec.id}
            </code>
            {manager && (
              <>
                <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-3 text-xs">
                  {JSON.stringify(spec.data, null, 2)}
                </pre>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    edit({
                      id: spec.id,
                      version: spec.version,
                      title: spec.title,
                      text: JSON.stringify(spec.data, null, 2),
                    })
                  }
                >
                  更新版本
                </Button>{" "}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("停用后，所有 Bot 都将无法读取此接口。"))
                      void submit({ action: "withdraw", id: spec.id, version: spec.version });
                  }}
                >
                  停用接口
                </Button>
              </>
            )}
          </div>
          <div className="space-y-3 rounded-xl border p-4">
            <h3 className="font-semibold">为我的 Bot 申请</h3>
            {!bot ? (
              <p className="text-sm text-muted-foreground">当前没有可申请的 Bot。</p>
            ) : (
              <>
                <select
                  aria-label="调用 Bot"
                  className="rounded-lg border bg-background p-2"
                  value={bot}
                  onChange={(e) => {
                    choose(e.target.value);
                    setSecret("");
                  }}
                >
                  {data.consumers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                {mine && <span className="ml-2 text-sm">{labels[mine.state]}</span>}
                {
                  <div className="space-y-2 text-sm">
                    <p>
                      Bot 可用专用密钥 POST 到上述地址的 /requests 路径，提交包含 reason 的
                      JSON。获批后用同一密钥 GET 该地址，两个请求都使用 Authorization: Bearer
                      请求头。
                    </p>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (confirm("生成后，此 Bot 在该接口上的旧调用密钥将失效。"))
                          void submit({ action: "credential", id: spec.id, consumer: bot });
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
          {manager && (
            <section className="space-y-3">
              <div className="flex items-center justify-between"><h3 className="font-semibold">访问审批</h3><Button variant="ghost" size="sm" onClick={()=>reload(v=>v+1)}>刷新申请</Button></div>
              {!grants.some((g) => g.state !== "registered") && (
                <p className="text-sm text-muted-foreground">暂无申请</p>
              )}
              {grants
                .filter((g) => g.state !== "registered")
                .map((g) => (
                  <div key={g.id} className="rounded-xl border p-3">
                    <strong>{g.name}</strong> · {labels[g.state]}<p className="break-all text-xs text-muted-foreground">负责人 {g.owner} · Bot ID {g.consumer}</p>
                    <p className="my-2 whitespace-pre-wrap text-sm">{g.reason}</p>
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
