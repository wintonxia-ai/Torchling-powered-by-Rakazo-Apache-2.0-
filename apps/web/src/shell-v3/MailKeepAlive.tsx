import { Button, FieldLabel, Input, OptionSelect, toast } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  TorchlingHostActionRequest as Action,
  TorchlingHostActionResult as Result,
  TorchlingMountHandle,
} from "@torchlink/core-sdk";
import type { ReactNode } from "react";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { TorchlingModal } from "../components/TorchlingModal";
import { titleIssue } from "../lib/title-guard";
import { isoDay } from "../pages/torchling/connected/model";
import {
  capabilities,
  command,
  mailKey,
  result,
  safeDraft,
  validMailRequest,
} from "../pages/torchling/torchlink/mail-bridge";
import {
  clearAllComposeSnaps,
  clearComposeSnap,
  readComposeDom,
  readComposeSnap,
  splitAddr,
  writeComposeSnap,
} from "../pages/torchling/torchlink/mail-compose-keep";
import { MailSlot } from "../pages/torchling/torchlink/slots";
import { onNavigationReset, useNavigationAccess } from "./navigation-cache";
import { useWorkspace } from "./workspace-context";

const reminderNote = "已开启：开始前 15 分钟站内提醒";
function scheduleWhen(start: Date) {
  return `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 ${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
}

const PreviewHost = lazy(() =>
  import("../components/rich-preview/PreviewHost").then((m) => ({ default: m.PreviewHost })),
);
const Fallback = lazy(async () => ({
  default: (await import("../pages/torchling/connected/ConnectedPage")).ConnectedPage,
}));
type Reference = { thread: string; refId: string };
type SpaceRef = { id: string; kind?: string };
type Commands = {
  space: string;
  canUseInSpace: (spaceId: string) => boolean;
  pick: (thread: string) => Promise<void>;
  draft: (text: string) => void;
  reference?: Reference;
  clear: () => void;
};
export const MailContext = createContext<Commands | null>(null);
const PERSONAL_MAIL_SPACE_KINDS = new Set(["private", "ai-organization", "project"]);

export function isPersonalMailReferenceSpace(
  spaces: readonly SpaceRef[],
  spaceId: string | undefined,
): boolean {
  if (!spaceId) return false;
  const space = spaces.find((item) => item.id === spaceId);
  if (!space || space.kind === "shared") return false;
  return !space.kind || PERSONAL_MAIL_SPACE_KINDS.has(space.kind);
}

export function mailCanUseInSpace(
  mail: { space: string; canUseInSpace?: (spaceId: string) => boolean } | null,
  spaceId: string | undefined,
): boolean {
  if (!mail || !spaceId) return false;
  return mail.canUseInSpace ? mail.canUseInSpace(spaceId) : mail.space === spaceId;
}

function keepAliveMailSpace(spaces: readonly SpaceRef[], live: string): string {
  if (!live) return "";
  const privateId = spaces.find((space) => space.kind === "private")?.id;
  if (privateId) return privateId;
  const liveSpace = spaces.find((space) => space.id === live);
  if (liveSpace && liveSpace.kind !== "shared") return live;
  return spaces.find((space) => space.kind !== "shared")?.id ?? live;
}
type Disk = { id: string; kind: string; name: string; permission: string };
type Pending = { req: Action; finish: (result: Result) => void };

export function MailKeepAlive({ children }: { children: ReactNode }) {
  const { data, denied, activeSpaceId, route } = useWorkspace();
  const access = useNavigationAccess();
  const scopeKey = `${data.uid}:${access.org ?? location.origin}:${access.sessionEpoch}:${access.permissionEpoch}`;
  const allowed = !denied && !access.blocked && (!access.uid || access.uid === data.uid);
  const live =
    allowed && data.spaces.some((s) => s.id === activeSpaceId) ? (activeSpaceId ?? "") : "";
  // Anchor the keep-alive mailbox to the private space (or first non-shared space)
  // so switching private Bot / AI organization / project chats reuses one Panel.
  const preferred = live ? keepAliveMailSpace(data.spaces, live) : "";
  const held = useRef({ scopeKey, space: preferred });
  if (
    !allowed ||
    held.current.scopeKey !== scopeKey ||
    (held.current.space && !data.spaces.some((s) => s.id === held.current.space))
  ) {
    held.current = { scopeKey, space: preferred };
  } else if (preferred && !held.current.space) {
    held.current.space = preferred;
  }
  const space = held.current.space || preferred;
  const id = mailKey(
    data.uid,
    access.org ?? location.origin,
    space,
    "",
    access.sessionEpoch,
    access.permissionEpoch,
  );
  const [commands, setCommands] = useState<{ id: string; value: Commands }>();
  const enabled = allowed && !!space;
  const seenScope = useRef(scopeKey);
  useEffect(() => onNavigationReset(() => clearAllComposeSnaps()), []);
  useEffect(() => {
    if (!allowed) clearAllComposeSnaps();
    if (seenScope.current !== scopeKey) {
      clearAllComposeSnaps();
      seenScope.current = scopeKey;
    }
  }, [allowed, scopeKey]);
  return (
    <MailContext.Provider value={enabled && commands?.id === id ? commands.value : null}>
      {enabled && (
        <Panel key={id} id={id} visible={route === "mail"} space={space} bind={setCommands} />
      )}
      {children}
    </MailContext.Provider>
  );
}
function Panel({
  id,
  space,
  visible,
  bind,
}: {
  id: string;
  space: string;
  visible: boolean;
  bind: (entry: { id: string; value: Commands } | undefined) => void;
}) {
  const { data, directory } = useWorkspace();
  const spacesRef = useRef(data.spaces);
  spacesRef.current = data.spaces;
  const cache = useQueryClient();
  const navigate = useNavigate();
  const handle = useRef<TorchlingMountHandle | null>(null);
  const mailbox = useRef("");
  const authenticatedMailbox = useRef("");
  const target = useRef<{ requestId: string; thread: string } | undefined>(undefined);
  const [reference, setReference] = useState<Reference>();
  const [display, setDisplay] = useState<"pick" | "draft">();
  const access = useNavigationAccess();
  const [identity, setIdentity] = useState("");
  const [ready, setReady] = useState(false);
  const [subjectIssue, setSubjectIssue] = useState("");
  const restored = useRef("");
  const composeOpen = useRef(false);
  const [invalid, lock] = useState(false);
  const [pending, setPending] = useState<Pending>();
  const pendingRef = useRef<Pending | undefined>(undefined);
  const controller = useRef(new AbortController());
  const active = visible || !!display;
  const currentSpace = data.spaces.find((s) => s.id === space);
  const actionSpace =
    currentSpace?.kind === "shared"
      ? (data.spaces.find((s) => s.kind === "private")?.id ??
        data.spaces.find((s) => s.kind === "project" || s.kind === "ai-organization")?.id ??
        space)
      : space;
  const invalidate = useCallback(() => {
    controller.current.abort();
    lock(true);
    setReady(false);
    setReference(undefined);
    setIdentity("");
    target.current = undefined;
    mailbox.current = "";
    authenticatedMailbox.current = "";
    if (identity) clearComposeSnap(identity);
    setPending(undefined);
    setDisplay(undefined);
    pendingRef.current?.finish(result(pendingRef.current.req.requestId, "denied"));
    pendingRef.current = undefined;
    bind(undefined);
    cache.removeQueries({ queryKey: ["torchling", data.uid, "torchlink", space] });
  }, [cache, data.uid, space, bind, identity]);
  const syncMailbox = useCallback(
    (mailboxId: string) => {
      if (!mailboxId || controller.current.signal.aborted) return false;
      if (mailbox.current && mailbox.current !== mailboxId) {
        invalidate();
        setIdentity("");
        return false;
      }
      mailbox.current = mailboxId;
      setIdentity(
        mailKey(
          data.uid,
          access.org ?? location.origin,
          space,
          mailboxId,
          access.sessionEpoch,
          access.permissionEpoch,
        ),
      );
      setReady(true);
      return true;
    },
    [access.org, access.permissionEpoch, access.sessionEpoch, data.uid, invalidate, space],
  );
  useLayoutEffect(() => {
    const current = new AbortController();
    controller.current = current;
    return () => {
      current.abort();
      pendingRef.current?.finish(result(pendingRef.current.req.requestId, "cancelled"));
      pendingRef.current = undefined;
      bind(undefined);
    };
  }, [bind]);
  useEffect(() => {
    if (visible || !pendingRef.current) return;
    const stale = pendingRef.current;
    pendingRef.current = undefined;
    setPending(undefined);
    stale.finish(result(stale.req.requestId, "cancelled"));
  }, [visible]);
  useLayoutEffect(() => {
    if (!ready || invalid) return;
    const token = controller.current.signal;
    bind({
      id,
      value: {
        space,
        canUseInSpace: (spaceId) => isPersonalMailReferenceSpace(spacesRef.current, spaceId),
        reference,
        clear: () => setReference(undefined),
        pick: async (thread) => {
          const mount = handle.current;
          if (!mount || token.aborted) return;
          const requestId = crypto.randomUUID();
          target.current = { thread, requestId };
          setDisplay("pick");
          try {
            const out = await mount.pickMail({ requestId, title: "选择引用邮件" });
            if (
              !token.aborted &&
              out.status === "created" &&
              out.requestId === requestId &&
              out.resourceRef &&
              /^[a-f0-9-]{36}$/i.test(out.resourceRef)
            )
              setReference({ thread, refId: out.resourceRef });
          } finally {
            if (target.current?.requestId === requestId) {
              target.current = undefined;
              setDisplay(undefined);
            }
          }
        },
        draft: (text) => {
          if (!handle.current || token.aborted) return;
          setDisplay("draft");
          handle.current.openDraft(safeDraft("", text));
        },
      },
    });
  }, [ready, invalid, id, bind, space, reference]);
  const send = async (req: Action, choice: Parameters<typeof command>[1]) => {
    const signal = controller.current.signal;
    if (
      (req.type === "mail.toTask" || req.type === "mail.toSchedule") &&
      (!choice.start || Number.isNaN(choice.start.getTime()))
    ) {
      const message = "请选择有效的时间后再确认";
      toast.error(message);
      return result(req.requestId, "denied", undefined, message);
    }
    try {
      const payload = command(req, choice);
      const targetSpace = req.type === "mail.referenceSelected" ? space : actionSpace;
      const response = await fetch("/api/v1/torchling/torchlink/host-actions", {
        method: "POST",
        signal,
        mode: "same-origin",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "content-type": "application/json", "x-rakazo-space-id": targetSpace },
        body: JSON.stringify(payload),
      });
      signal.throwIfAborted();
      const sharedUnwritable =
        response.status === 403 && currentSpace?.kind === "shared" && targetSpace === space;
      if (response.status === 401 || (response.status === 403 && !sharedUnwritable)) invalidate();
      if (!response.ok) {
        const message = sharedUnwritable
          ? "当前共享空间不支持直接写入任务或日程，请切换到私人空间后重试"
          : response.status === 401
            ? "邮箱会话已失效，请重新验证邮箱"
            : response.status === 403
              ? "当前空间无权执行该邮件操作，请核对空间权限"
              : response.status === 409
                ? "该邮件操作已存在冲突，请刷新后重试"
                : "邮件操作未能完成，请稍后重试";
        toast.error(message);
        return result(
          req.requestId,
          response.status === 409 ? "conflict" : "denied",
          undefined,
          message,
        );
      }
      const value = await response.json();
      signal.throwIfAborted();
      if (
        value.source !== "external_mail" ||
        value.tainted !== true ||
        typeof value.resourceRef !== "string"
      )
        throw Error("邮件操作返回结果异常，请稍后重试");
      if (req.type !== "mail.referenceSelected") {
        if (req.type === "mail.toSchedule" && choice.start) {
          const day = isoDay(choice.start);
          const scheduleQuery =
            targetSpace !== space
              ? `date=${day}&spaceId=${encodeURIComponent(targetSpace)}`
              : `date=${day}`;
          toast.success(
            `已创建日程：${scheduleWhen(choice.start)} 至 ${scheduleWhen(new Date(choice.start.getTime() + 3600000))}`,
            {
              duration: 15000,
              action: {
                label: "查看日程",
                onClick: () => navigate(`/w/schedule?${scheduleQuery}`),
              },
            },
          );
        } else
          toast.success(
            req.type === "mail.saveAttachment"
              ? "已转存附件"
              : req.type === "mail.toTask"
                ? "已创建个人任务"
                : "已创建日程",
          );
      }
      void cache.invalidateQueries({ queryKey: ["torchling", data.uid] });
      return result(req.requestId, "created", value.resourceRef);
    } catch (error) {
      if (signal.aborted) return result(req.requestId, "cancelled");
      const message =
        error instanceof Error && error.message ? error.message : "邮件操作未能完成，请稍后重试";
      toast.error(message);
      return result(req.requestId, "denied", undefined, message);
    }
  };
  const action = async (req: Action) => {
    if (controller.current.signal.aborted || req.v !== 1) return result(req.requestId, "denied");
    if (req.type === "mail.sessionInvalid") {
      invalidate();
      return;
    }
    if (req.type === "mail.ready" && req.mailboxId) {
      syncMailbox(req.mailboxId);
      return;
    }
    if (
      !mailbox.current &&
      req.mailboxId &&
      authenticatedMailbox.current &&
      req.mailboxId === authenticatedMailbox.current
    ) {
      syncMailbox(req.mailboxId);
    }
    if (req.type === "mail.inviteStatus") {
      // Treat the envelope as a hint only. Never forward its payload or create a calendar entry.
      if (mailbox.current && req.mailboxId === mailbox.current)
        void cache.invalidateQueries({
          queryKey: ["torchling", data.uid, "native-events", space, "invitations"],
        });
      return;
    }
    if (req.type === "mail.draftSaved") {
      if (req.mailboxId === mailbox.current) toast.success("草稿已保存");
      return;
    }
    if (!validMailRequest(req, mailbox.current)) {
      const message = !mailbox.current
        ? "邮箱尚未完成初始化，请稍后重试"
        : "邮件会话状态异常，请刷新邮箱后重试";
      if (
        req.type === "mail.toTask" ||
        req.type === "mail.toSchedule" ||
        req.type === "mail.saveAttachment"
      )
        toast.error(message);
      return result(req.requestId, "denied", undefined, message);
    }
    if (req.type === "mail.referenceSelected") {
      if (target.current?.requestId !== req.requestId) return result(req.requestId, "denied");
      return send(req, { targetThread: target.current.thread });
    }
    if (!visible || pendingRef.current) return result(req.requestId, "denied");
    return new Promise<Result>((finish) => {
      let settled = false;
      const settle = (out: Result) => {
        if (settled) return;
        settled = true;
        finish(out);
      };
      const entry: Pending = { req, finish: settle };
      pendingRef.current = entry;
      setPending(entry);
    });
  };
  useLayoutEffect(() => {
    if (!identity) return;
    const snap = readComposeDom();
    if (snap) {
      writeComposeSnap(identity, snap);
      composeOpen.current = true;
    }
    if (!visible) {
      restored.current = "";
      return;
    }
    if (snap) return;
    const held = readComposeSnap(identity);
    if (!held) return;
    const mount = handle.current;
    if (!mount || restored.current === identity) return;
    restored.current = identity;
    mount.openDraft({
      mode: "new",
      senderMode: "human",
      to: splitAddr(held.to),
      cc: splitAddr(held.cc),
      subject: held.subject,
      body: held.body,
    });
  }, [visible, identity, ready]);
  useEffect(() => {
    if (!visible || !identity) return;
    const persist = () => {
      const snap = readComposeDom();
      if (!snap) return;
      writeComposeSnap(identity, snap);
      composeOpen.current = true;
    };
    const check = () => {
      const subject = document.querySelector<HTMLInputElement>("#compose-subject")?.value ?? "";
      setSubjectIssue(subject ? titleIssue(subject, 200, "主题") : "");
    };
    const onClick = (event: MouseEvent) => {
      if (!(event.target as Element | null)?.closest("[data-mail-workspace]")) return;
      const button = (event.target as Element | null)?.closest("button");
      if (!button || !/发送邮件|分别发送/.test(button.textContent ?? "")) return;
      const subject = document.querySelector<HTMLInputElement>("#compose-subject")?.value ?? "";
      const issue = subject.trim() ? titleIssue(subject, 200, "主题") : "";
      if (!issue) return;
      event.preventDefault();
      event.stopPropagation();
      setSubjectIssue(issue);
    };
    const onInput = (event: Event) => {
      const id = (event.target as HTMLElement | null)?.id;
      if (id === "compose-subject") check();
      if (
        id === "compose-subject" ||
        id === "compose-body" ||
        id === "compose-to" ||
        id === "compose-cc"
      )
        persist();
    };
    const watch = new MutationObserver(() => {
      if (!visible) return;
      const open = !!document.querySelector("#compose-subject");
      if (open) {
        persist();
        return;
      }
      if (composeOpen.current) {
        clearComposeSnap(identity);
        composeOpen.current = false;
        restored.current = "";
      }
    });
    persist();
    watch.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("click", onClick, true);
    document.addEventListener("input", onInput, true);
    return () => {
      watch.disconnect();
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("input", onInput, true);
    };
  }, [visible, identity]);
  if (invalid)
    return visible ? (
      <Button
        onClick={() => {
          controller.current = new AbortController();
          mailbox.current = "";
          authenticatedMailbox.current = "";
          lock(false);
        }}
      >
        重新验证邮箱
      </Button>
    ) : null;
  return (
    <>
      <div
        data-mail-workspace=""
        inert={!active}
        hidden={!active}
        className={
          display
            ? "absolute inset-0 z-40 flex flex-col bg-background"
            : visible
              ? "flex min-h-0 min-w-0 flex-1 flex-col"
              : "hidden"
        }
      >
        {display === "draft" && (
          <Button className="self-end" variant="ghost" onClick={() => setDisplay(undefined)}>
            返回工作台
          </Button>
        )}
        {subjectIssue && visible && (
          <p role="alert" className="px-4 py-2 text-body-sm text-destructive">
            {subjectIssue}
          </p>
        )}
        <MailSlot
          key={id}
          uid={data.uid}
          spaceId={space}
          bridge={{
            visible: active,
            handle,
            action,
            capabilities,
            invalidate,
            onMailboxReady: (mailboxId) => {
              authenticatedMailbox.current = mailboxId;
              syncMailbox(mailboxId);
            },
            authenticatedMailbox,
          }}
        >
          {visible && data.spaces.some((s) => s.id === space && s.kind === "private") ? (
            <Suspense fallback={null}>
              <Fallback section="mail" uid={data.uid} directory={directory} />
            </Suspense>
          ) : null}
        </MailSlot>
      </div>
      {visible && pending && (
        <Confirm
          key={pending.req.requestId}
          space={actionSpace}
          identity={identity}
          invalidate={invalidate}
          signal={controller.current.signal}
          req={pending.req}
          done={async (choice) => {
            const current = pending;
            try {
              const out = choice
                ? await send(current.req, choice)
                : result(current.req.requestId, "cancelled");
              current.finish(out);
            } finally {
              if (pendingRef.current === current) pendingRef.current = undefined;
              setPending((activePending) =>
                activePending === current ? undefined : activePending,
              );
            }
          }}
        />
      )}
    </>
  );
}
function Confirm({
  signal,
  invalidate,
  identity,
  req,
  space,
  done,
}: {
  req: Action;
  signal: AbortSignal;
  invalidate: () => void;
  identity: string;
  space: string;
  done: (choice?: Parameters<typeof command>[1]) => Promise<void>;
}) {
  const attachment = req.type === "mail.saveAttachment";
  const [start, setStart] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    return new Date(d.getTime() - 60000 * d.getTimezoneOffset()).toISOString().slice(0, 16);
  });
  const [diskId, setDisk] = useState("");
  const disks = useQuery({
    queryKey: ["torchling", "mail-disks", identity, space, req.requestId],
    enabled: attachment,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/v1/torchling/file-spaces/catalog", {
        headers: { "x-rakazo-space-id": space },
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw Error();
      const data = (await response.json()) as { spaces: Disk[] };
      return data.spaces.filter(
        (s) => s.permission === "manage" && ["private", "project"].includes(s.kind),
      );
    },
  });
  const disk = disks.data?.find((d) => d.id === diskId);
  const [busy, setBusy] = useState(false);
  const schedule = req.type === "mail.toSchedule";
  const [preview, show] = useState(false);
  if (attachment && preview)
    return (
      <Suspense fallback={<span role="status">正在打开预览…</span>}>
        <PreviewHost
          request={req}
          space={space}
          signal={signal}
          invalidate={invalidate}
          close={() => show(false)}
        />
      </Suspense>
    );
  return (
    <TorchlingModal
      title={attachment ? "转存附件" : schedule ? "新建一小时日程" : "新建个人任务"}
      busy={busy}
      onClose={() => void done()}
      footer={
        <>
          {attachment && (
            <Button variant="secondary" disabled={busy} onClick={() => show(true)}>
              仅预览
            </Button>
          )}
          <Button
            disabled={busy || (attachment ? !disk : !start)}
            onClick={() => {
              setBusy(true);
              void done(attachment ? { disk } : { start: new Date(start) });
            }}
          >
            确认
          </Button>
        </>
      }
    >
      <p className="truncate">
        {String(attachment ? (req.payload?.name ?? "") : (req.payload?.subject ?? "")).slice(
          0,
          200,
        )}
      </p>
      {attachment ? (
        <OptionSelect
          aria-label="转存到"
          value={diskId}
          options={[
            { value: "", label: disks.isError ? "无法读取微盘" : "请选择微盘或项目空间" },
            ...(disks.data ?? []).map((d) => ({ value: d.id, label: d.name })),
          ]}
          onValueChange={setDisk}
        />
      ) : (
        <>
          <FieldLabel>
            {schedule ? "开始时间（不邀请他人）" : "截止时间"}
            <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </FieldLabel>
          {schedule && (
            <p role="status" className="text-body-sm text-muted-foreground">
              {reminderNote}
            </p>
          )}
        </>
      )}
    </TorchlingModal>
  );
}
