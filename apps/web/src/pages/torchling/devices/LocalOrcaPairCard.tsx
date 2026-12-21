import { Button, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import type { Probe } from "./local-orca-api";
import { localJson, probe, root } from "./local-orca-api";
export function LocalOrcaPairCard({
  space,
  refresh,
  children,
}: {
  space: string;
  refresh: () => void;
  children: ReactNode;
}) {
  const [host, setHost] = useState<Probe>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [until, setUntil] = useState("");
  async function check(pair = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    setUntil("");
    try {
      const state = await probe(space);
      if (!state.enabled || !state.repos.length) throw Error("没有已核实的项目目录");
      if (pair) {
        if (state.runtime.runtimeId !== host?.runtime.runtimeId)
          throw Error("实例已变化，请重新探测");
        const device = await localJson<{ runtimeId: string; expiresAt: string }>(
          space,
          `${root}/local-orca/pair`,
          { requestId: crypto.randomUUID() },
        );
        if (device.runtimeId !== state.runtime.runtimeId) throw Error("请重新探测当前实例");
        setUntil(device.expiresAt);
        refresh();
      }
      setHost(state);
    } catch (e) {
      setHost(undefined);
      setError(e instanceof Error ? e.message : "无法配对");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <SectionHeading>本机 Orca</SectionHeading>
      {!host ? (
        children
      ) : (
        <p className="text-body-sm">
          版本 {host.runtime.appVersion}， 实例 {host.runtime.runtimeId.slice(0, 8)}，{" "}
          {host.repos.length} 个授权项目
        </p>
      )}
      {until && <p role="status">已配对此账号，有效至 {new Date(until).toLocaleString()}</p>}
      {error && <Notice tone="warning">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} variant="outline" onClick={() => void check()}>
          探测本机 Orca
        </Button>
        {host && (
          <Button disabled={busy} onClick={() => void check(true)}>
            一键配对本机 Orca 宿主
          </Button>
        )}
      </div>
    </section>
  );
}
