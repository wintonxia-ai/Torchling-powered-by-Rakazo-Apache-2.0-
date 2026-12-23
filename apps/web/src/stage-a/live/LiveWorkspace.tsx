import { Button } from "@rakazo/ui-web";
import type { ContextType, ReactNode } from "react";
import { useLayoutEffect, useState } from "react";
import { LiveOrigins } from "./Origins";
import type { Domain } from "./reducer";
import { LiveSlots } from "./slots";
import { connectStatus, useLiveRefresh, watch } from "./transport";
// The shell keys this boundary by authenticated identity, organization and space.
// Reconnection waits for a new authorized snapshot before remounting any children.
export function LiveWorkspace({
  subscriptionId,
  spaceId,
  slots,
  origins,
  children,
}: {
  subscriptionId: string;
  spaceId: string;
  slots: ContextType<typeof LiveSlots>;
  origins?: ContextType<typeof LiveOrigins>;
  children: ReactNode;
}) {
  const [step, set] = useState<"reading" | "open" | "lost" | "denied">("reading");
  const [blocked, deny] = useState<Set<Domain>>(() => new Set());
  const [attempt, reconnect] = useState(0);
  useLiveRefresh(() => {}, undefined, "debug");
  useLiveRefresh(() => {}, undefined, "execution");
  useLayoutEffect(() => {
    set("reading");
    let revoked = false;
    const off = watch((state, domain) => {
      if (revoked) return;
      if (state === "refresh") {
        set("open");
        return;
      }
      // Only the workspace status channel can revoke the workspace. Turn streams
      // clear their own partials and recheck the scoped chat history instead.
      if (state === "revoked" && domain === "conversation") {
        revoked = true;
        close();
        set("denied");
        return;
      }
      if (domain === "conversation") set("lost");
      else deny((before) => new Set([...before, domain]));
    });
    const close = connectStatus(subscriptionId, spaceId);
    return () => {
      off();
      close();
    };
  }, [spaceId, subscriptionId, attempt]);
  if (step !== "open")
    return (
      <section className="m-auto max-w-lg space-y-3 rounded-xl border bg-card p-5" role="status">
        <p>
          {step === "lost"
            ? "正在恢复连接，已暂时隐藏会话。"
            : step === "denied"
              ? "当前无权读取会话，请联系空间负责人。"
              : "正在核对会话权限…"}
        </p>
        {step !== "reading" && (
          <Button variant="outline" onClick={() => reconnect((a) => a + 1)}>
            重新核对
          </Button>
        )}
      </section>
    );
  const allowed = { ...slots };
  if (blocked.has("debug")) delete allowed.DebugAction;
  if (blocked.has("execution")) {
    delete allowed.NativeBindingSlot;
    delete allowed.ReviewSummary;
    delete allowed.ModeEditor;
  }
  return (
    <LiveSlots.Provider value={allowed}>
      <LiveOrigins.Provider value={origins}>{children}</LiveOrigins.Provider>
    </LiveSlots.Provider>
  );
}
