import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button } from "@rakazo/ui-web";
import { Mail } from "lucide-react";
import type { ReactNode } from "react";
import { Component, lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useConnection } from "./connection";
import type { MailBridge } from "./mail-bridge";
import type { MailState } from "./runtime";

const Passport = lazy(async () => ({ default: (await import("./runtime")).Passport }));

class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

type MailProps = { bridge?: MailBridge; uid: string; spaceId?: string; children: ReactNode };

export function MailSlot(props: MailProps) {
  return <Mailbox key={JSON.stringify([props.uid, props.spaceId])} {...props} />;
}

function Mailbox(props: MailProps) {
  const [attempt, retry] = useState(0);
  const [failed, fail] = useState(false);
  const fallback = (message = "邮件加载超时或暂时无响应") => (
    <div className="grid flex-1 place-items-center bg-background p-6">
      <section
        role="alert"
        className="flex flex-col items-center gap-4 rounded-2xl border bg-card px-10 py-8 text-center shadow-sm"
      >
        <Mail aria-hidden className="size-6 text-tone-gold" />
        <h2 className="text-body-lg font-semibold">{message}</h2>
        <Button
          size="sm"
          onClick={() => {
            fail(false);
            retry((n) => n + 1);
          }}
        >
          重新加载
        </Button>
      </section>
    </div>
  );
  if (failed) return fallback();
  return (
    <Boundary key={attempt} fallback={fallback()}>
      <MailAttempt {...props} onTimeout={() => fail(true)} fallback={fallback} />
    </Boundary>
  );
}

function MailAttempt({
  bridge,
  uid,
  spaceId,
  children,
  onTimeout,
  fallback,
}: MailProps & {
  onTimeout: () => void;
  fallback: (message?: string) => ReactNode;
}) {
  // A new attempt gets a fresh lazy component, including after a rejected import.
  const [Embedded] = useState(() => lazyComponent(() => import("./runtime").then((m) => m.Mail)));
  const status = useConnection(uid, spaceId, !!spaceId);
  const invalidate = bridge?.invalidate;
  useLayoutEffect(() => {
    if (
      status.error &&
      "status" in status.error &&
      (status.error.status === 401 || status.error.status === 403)
    )
      invalidate?.();
  }, [invalidate, status.error]);
  const [startup, settle] = useState<"pending" | MailState>("pending");
  const held = useRef(false);
  const onStartup = useCallback(
    (result: MailState) => {
      if (result === "authorization" || result === "forbidden") bridge?.invalidate();
      settle((previous) =>
        previous === "forbidden" || previous === "authorization" ? previous : result,
      );
    },
    [bridge?.invalidate],
  );
  if (!status.isPending && (status.isError || status.data !== true)) {
    held.current = false;
    if (startup !== "pending") settle("pending");
  } else if (startup === "ready" && status.data === true) {
    held.current = true;
  }
  const waiting =
    (!held.current && status.isPending) || (status.data === true && startup === "pending");
  useTimeout(onTimeout, waiting && !status.isError ? 8_000 : null);
  const loading = (
    <p role="status" className="p-5 text-body-sm text-muted-foreground">
      正在加载邮件…
    </p>
  );
  if (!spaceId || (status.isPending && !held.current)) return loading;
  if (status.isError || startup === "failed") return fallback();
  if (startup === "authorization")
    return fallback("企业邮箱暂未完成授权连接，请稍后刷新或联系管理员核对邮箱配置。");
  if (startup === "forbidden") return fallback("企业邮箱暂无访问权限，请联系管理员核对邮箱权限。");
  // Older deployments only support a private read-only mailbox.
  if (status.data === null) return children ?? fallback();
  if (!status.data && !held.current)
    return (
      <div className="grid flex-1 place-items-center bg-background p-6">
        <section className="max-w-md space-y-4 rounded-2xl border bg-card p-7 shadow-sm">
          <Mail className="size-6 text-tone-gold" />
          <h2 className="text-heading3 font-semibold">企业邮箱尚未配置</h2>
          <p className="text-body-sm leading-relaxed text-muted-foreground">
            请联系管理员开通邮箱，完成后刷新此页。
          </p>
        </section>
      </div>
    );
  return (
    <Suspense fallback={loading}>
      <Embedded bridge={bridge} spaceId={spaceId} uid={uid} onStartup={onStartup} />
    </Suspense>
  );
}

export function PassportSlot({
  uid,
  ...props
}: {
  uid: string;
  spaceId: string;
  botId: string;
  canEdit: boolean;
}) {
  const status = useConnection(uid, props.spaceId);
  const unavailable = (
    <p className="rounded-lg bg-muted px-3 py-2 text-body-sm text-muted-foreground">
      对外邮箱与名片尚未配置
    </p>
  );
  if (status.isPending) return null;
  if (!status.data || status.isError) return unavailable;
  return (
    <Boundary key={JSON.stringify([uid, props.spaceId, props.botId])} fallback={unavailable}>
      <Suspense fallback={null}>
        <Passport {...props} />
      </Suspense>
    </Boundary>
  );
}
