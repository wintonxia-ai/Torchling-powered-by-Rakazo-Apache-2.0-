import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { PreviewResult } from "@rakazo/contracts";
import { Button, OptionSelect, Textarea } from "@rakazo/ui-web";
import {
  Copy,
  Download,
  FileText,
  History,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelRight,
  Sparkles,
  X,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { lazy, Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useCopyText } from "../../lib/copy-text";
import { useMedia } from "../../lib/pages/pages";
import { useEventListener } from "../../lib/use-event-listener";
import { confirmPreviewDraft, usePreviewTargets } from "../rich-preview/preview-ai";
import { SpaLink } from "../SpaLink";
import { TorchlingModal } from "../TorchlingModal";
import type { Selection } from "./AiCollabSidebar";
import { AiCollabSidebar } from "./AiCollabSidebar";
import type { Client, HostEvent } from "./api";
import {
  beginOpen,
  client,
  DocumentError,
  downloadBlob,
  enterCollab,
  issue,
  requestCollab,
  requireActive,
  stream,
  subscribe,
} from "./api";
import type { Merge } from "./ConflictMergeModal";
import { ConflictMergeModal } from "./ConflictMergeModal";
import { DownloadStatus } from "./DownloadStatus";
import { RevisionHistoryDrawer } from "./RevisionHistoryDrawer";
import { editors } from "./registry";
import type { Annotation, EditorSessionHandle, FileReference, SavePayload, Ticket } from "./types";
import { canEdit, visibleLabel } from "./types";

const sourceLabels = new Map([
  ["private_disk", "私人空间"],
  ["project_disk", "项目空间"],
  ["company_disk", "企业公共空间"],
  ["ai_org_disk", "AI 组织空间"],
  ["workbench_conversation", "工作台会话"],
  ["public_bot_conversation", "公共助手会话"],
  ["group_chat", "群聊会话"],
  ["direct_dialogue", "私聊对话"],
  ["bot_knowledge", "智能体知识库"],
  ["work_order", "工作单"],
  ["work_delivery", "工作交付"],
  ["enterprise_standard", "企业规范"],
  ["ai_org_charter", "AI 组织纲领"],
]);

const style = `
[data-testid=doc-host] [data-modal-body]{overflow:hidden}
[data-testid=doc-host] header{background:var(--card);border-bottom:1px solid var(--border)}
[data-testid=doc-host] button{min-height:36px;min-width:32px}
[data-testid=doc-host] :focus-visible{outline:2px solid var(--ring);outline-offset:-2px}
[data-testid=doc-host] button[aria-pressed=true]{color:var(--sidebar-accent-foreground);background:var(--sidebar-accent)}
.doc-prose{width:100%;min-width:0;max-width:none;box-sizing:border-box}
.doc-scroll{min-height:0;min-width:0;flex:1;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
.doc-tools{display:flex;align-items:center;gap:4px;justify-content:center;flex-wrap:wrap;background:var(--muted);padding:6px 12px;border-bottom:1px solid var(--border)}
.doc-prose{font-size:16px;line-height:1.9;padding:48px clamp(20px,6vw,84px) 96px;min-height:540px;overflow-wrap:anywhere}
[data-testid=doc-host] .doc-prose:focus-within{outline:2px solid var(--ring);outline-offset:-2px}
.doc-prose h1,.doc-prose h2,.doc-prose h3,.doc-prose h4{font-weight:650;line-height:1.4;margin:1.4em 0 .6em}
.doc-prose h1{font-size:1.95em;letter-spacing:-.025em}
.doc-prose h2{font-size:1.38em}
.doc-prose h3{font-size:1.15em}
.doc-prose>:first-child{margin-top:0}
.doc-prose p,.doc-prose ul,.doc-prose ol{margin:.7em 0}
.doc-prose ol,.doc-prose ul{list-style:revert;padding-left:1.5em}
.doc-prose ul[data-type=taskList]{padding:0;list-style:none}
.doc-prose li[data-checked]{display:flex;align-items:center;gap:.5rem}
.doc-prose li p,.doc-prose td p,.doc-prose th p{margin:0}
.doc-prose blockquote{border-left:3px solid var(--primary);color:var(--foreground);background:var(--sidebar-accent);margin:1.25em 0;padding:.25em 1em}
.doc-prose pre{background:var(--muted);padding:1em;border-radius:8px;white-space:pre-wrap}
.doc-prose table{width:100%;border-collapse:collapse;table-layout:fixed;margin:1em 0}
.doc-prose th,.doc-prose td{padding:.6em .9em;border-bottom:1px solid var(--border);text-align:left}
.doc-prose th{background:var(--muted);font-weight:600}
.doc-prose img{max-width:100%}
.doc-prose a{color:var(--primary);text-decoration:underline}
.doc-prose ::selection{background:var(--primary);color:var(--primary-foreground)}
@media(max-width:700px){
[data-testid=doc-host][data-full-screen=true]{border-radius:0}
[data-testid=doc-host] header{padding:10px;gap:4px;flex-wrap:nowrap;overflow:visible}
[data-testid=doc-host] header [role=menu]{max-width:min(18rem,calc(100vw-1.5rem))}
[data-testid=doc-host] header [role=menu] button{min-height:32px;min-width:32px}
[data-testid=doc-host] header>div:first-of-type p,[data-testid=doc-host] .doc-wide{display:none}
[data-testid=doc-host] .doc-tools{padding:4px;max-height:30dvh;overflow:auto}
[data-testid=doc-host] .doc-drawer{position:absolute;inset:0;width:100%}
.doc-prose{padding-top:24px;font-size:15px}
}
[data-testid=doc-host][data-doc-surface=pane] header{padding:10px 12px;gap:6px;flex-wrap:wrap;overflow:visible}
[data-testid=doc-host][data-doc-surface=pane] header [role=menu]{max-width:min(18rem,calc(100%-1rem))}
[data-testid=doc-host][data-doc-surface=pane] header [role=menu] button{min-height:32px;min-width:32px}
[data-testid=doc-host][data-doc-surface=pane] .doc-tools{padding:6px 8px}
[data-testid=doc-host][data-doc-surface=pane] .doc-drawer{position:absolute;inset:0;width:100%}
[data-testid=doc-host][data-doc-surface=pane] .doc-prose{padding:20px 24px 64px;font-size:15px}
`;
const labels = { ai: "AI 协作", history: "版本历史", refs: "引用", details: "更多" };
const ONLINE_RECONNECT_DEBOUNCE_MS = 350;
const AUTO_RECOVERED_NOTICE = "连接已恢复，已自动重新连接文档。";
type Panel = keyof typeof labels;
type ConfirmAction = "close" | "expand" | "details";
type Props = {
  file: FileReference;
  close: () => void;
  surface?: "modal" | "pane";
  onExpandModal?: () => void;
  onBackToDetails?: () => void;
};
type Attempt = { n: number; mode?: Ticket["derivedPerm"]; revisionId?: string };
const ShadowReview = lazy(() => import("./adapters/office-shadow-review"));

export function DocumentHostModal({
  file,
  close,
  surface = "modal",
  onExpandModal,
  onBackToDetails,
}: Props) {
  return (
    <DocumentHost
      key={JSON.stringify([
        file.docId,
        file.url,
        file.name,
        file.size,
        file.revisionId,
        file.space,
        file.botId,
        file.conversationId,
      ])}
      file={file}
      close={close}
      surface={surface}
      onExpandModal={onExpandModal}
      onBackToDetails={onBackToDetails}
    />
  );
}
function DocumentHost({ file, close, surface = "modal", onExpandModal, onBackToDetails }: Props) {
  const isPane = surface === "pane";
  const [attempt, retry] = useState<Attempt>({ n: 0, revisionId: file.revisionId });
  const [wide, setWide] = useState(false);
  const [transfer, setTransfer] = useState<{ text: string; done?: boolean; failed?: boolean }>();
  useTimeout(() => setTransfer(undefined), transfer?.done ? 4000 : null, transfer);
  const [full, toggle] = useState(false);
  const compact = useMedia("(max-width: 700px)");
  const [tools, openTools] = useState(false);
  const [api, connect] = useState<Client>();
  const [source, sourceText] = useState<string>();
  const [copied, copy, copyFailed, clearCopy] = useCopyText();
  const resetCopy = useRef(clearCopy);
  resetCopy.current = clearCopy;
  const [failure, fail] = useState("");
  const [reconnecting, setReconnecting] = useState(false);
  const [message, notify] = useState("");
  useTimeout(() => notify(""), message === AUTO_RECOVERED_NOTICE ? 4000 : null, message);
  const freezeKindRef = useRef<"network" | "other" | null>(null);
  const onlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRecoveringRef = useRef(false);
  const clearOnlineTimer = useCallback(() => {
    if (onlineTimerRef.current !== null) {
      clearTimeout(onlineTimerRef.current);
      onlineTimerRef.current = null;
    }
  }, []);
  const [pending, wait] = useState(false);
  const [dirty, change] = useState(false);
  const [fallback, readOnly] = useState(false);
  const [panel, show] = useState<Panel>();
  const [confirm, ask] = useState<ConfirmAction | null>(null);
  const [shadow, review] = useState<
    import("./adapters/office-shadow-review").ShadowReviewProps & { id: string }
  >();
  const [merge, compare] = useState<Merge>();
  const [selection, select] = useState<Selection>();
  const [annotations, setNotes] = useState<Annotation[]>([]);
  const paneRef = useRef<HTMLElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const session = useRef<EditorSessionHandle>(null);
  const trigger = useRef<HTMLElement>(null);
  const closePanel = useRef<HTMLButtonElement>(null);
  const current = useRef<ReturnType<typeof beginOpen>>(null);
  const previous = useRef<Pick<Ticket, "ticketId" | "globalAclEpoch" | "userAclEpoch"> | undefined>(
    undefined,
  );
  const onSave = useRef<() => Promise<void>>(async () => {});
  const lock = useRef(false);
  const [opener] = useState(() => document.activeElement as HTMLButtonElement | null);
  const returnFocus = useRef(opener);
  const [list] = useState(() =>
    opener?.closest<HTMLElement>("[role=list],ul,main,[data-file-list]"),
  );
  const t = api?.t;
  const ticketRef = useRef(t);
  ticketRef.current = t;
  const [output, setOutput] = useState<PreviewResult>();
  const [target, choose] = useState("");
  const destinations = usePreviewTargets(t, file.space);
  const selected = destinations.find((d) => d.value === target);
  const sourceLabel = t && (sourceLabels.get(t.sourceLabel) ?? visibleLabel(t.sourceLabel));
  const writable =
    t && canEdit(t) && !fallback && editors.resolve(t)?.capabilities.includes("edit");
  const reset = useCallback(() => {
    clearOnlineTimer();
    current.current?.cancel();
    session.current?.purgeAndBlank("结束当前会话");
    session.current = null;
    current.current = null;
    connect(undefined);
    sourceText(undefined);
    setOutput(undefined);
    choose("");
    resetCopy.current?.();
    compare(undefined);
    review(undefined);
    select(undefined);
    show(undefined);
    setNotes([]);
    change(false);
    readOnly(false);
    setTransfer(undefined);
    setReconnecting(false);
    notify("");
    wait(false);
    ask(null);
    lock.current = false;
  }, [clearOnlineTimer]);
  const reopen = useCallback(
    (revisionId?: string, mode?: Attempt["mode"]) => {
      freezeKindRef.current = null;
      reset();
      fail("");
      retry((prev) => ({ n: prev.n + 1, revisionId, mode }));
    },
    [reset],
  );
  const deny = useCallback(
    (msg: string, kind: "network" | "other" = "other") => {
      flushSync(() => {
        freezeKindRef.current = kind;
        autoRecoveringRef.current = false;
        reset();
        fail(msg);
      });
    },
    [reset],
  );
  const revoked = useCallback(
    ({ kind, newGlobalAclEpoch, newUserAclEpoch }: HostEvent) => {
      if (kind === "revoke_read") {
        previous.current = undefined;
        deny("文档访问权限已撤销，内容已清空。", "other");
        return;
      }
      if (previous.current) {
        previous.current.globalAclEpoch = Math.max(
          previous.current.globalAclEpoch,
          newGlobalAclEpoch ?? 0,
        );
        previous.current.userAclEpoch = Math.max(
          previous.current.userAclEpoch,
          newUserAclEpoch ?? 0,
        );
      }
      session.current?.freezeReadOnly("权限变更");
      flushSync(() =>
        reopen(
          attempt.revisionId,
          kind === "refresh" ? attempt.mode : kind === "downgrade_comment" ? "comment" : "read",
        ),
      );
    },
    [deny, reopen, attempt.revisionId, attempt.mode],
  );
  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof DocumentError && e.code === "WRITE_DOWNGRADED_READONLY") {
        revoked({ kind: "downgrade_readonly", reason: "写权限已调整" });
        return;
      }
      if (e instanceof DocumentError && e.code === "WRITE_DOWNGRADED_COMMENT") {
        revoked({ kind: "downgrade_comment", reason: "写权限已调整" });
        return;
      }
      const isAuthOrPolicy = e instanceof DocumentError && [401, 403, 404, 422].includes(e.status);
      deny(
        e instanceof DocumentError ? e.message : "文件加载失败，请检查网络或文件格式。",
        isAuthOrPolicy ? "other" : "network",
      );
    },
    [deny, revoked],
  );
  const drop = useCallback(
    () => deny("权限连接已断开，已停止写入。请重新连接后重试。", "network"),
    [deny],
  );
  const offline = useCallback(() => {
    if (ticketRef.current?.collab?.engine === "yjs") return;
    drop();
  }, [drop]);
  useEventListener(window, "offline", offline);
  useTimeout(drop, !t && !failure ? 15000 : null, attempt);
  useEventListener(window, "online", () => {
    if (!failure || freezeKindRef.current !== "network") return;
    clearOnlineTimer();
    setReconnecting(true);
    onlineTimerRef.current = setTimeout(() => {
      onlineTimerRef.current = null;
      autoRecoveringRef.current = true;
      reopen(attempt.revisionId, attempt.mode);
    }, ONLINE_RECONNECT_DEBOUNCE_MS);
  });
  useTimeout(
    () => deny("文档授权已失效，请重新打开。"),
    t ? Math.max(0, Date.parse(t.expiresAt) - Date.now()) : null,
    t,
  );
  useTimeout(
    () => {
      if (t?.collab) revoked({ kind: "refresh", reason: "更新协作授权" });
    },
    t?.collab
      ? Math.max(
          0,
          Date.parse(t.collab.expiresAt) -
            Date.now() -
            Math.min(15000, (Date.parse(t.collab.expiresAt) - Date.now()) / 4),
        )
      : null,
    t,
  );
  const { url, docId, name, size, space, botId, conversationId } = file;
  useLayoutEffect(() => {
    const op = beginOpen();
    current.current = op;
    const { signal } = op;
    const ref = {
      url,
      docId,
      name,
      size,
      space,
      botId,
      conversationId,
      revisionId: attempt.revisionId,
    };
    const alive = () => !signal.aborted && current.current?.seq === op.seq;
    const error = (e: unknown) => {
      if (alive()) handleError(e);
    };
    async function start() {
      let ticket = await issue(ref, signal, attempt.mode);
      if (!alive()) return;
      const old = previous.current;
      if (
        old &&
        (old.ticketId === ticket.ticketId ||
          old.globalAclEpoch > ticket.globalAclEpoch ||
          old.userAclEpoch > ticket.userAclEpoch)
      )
        throw new DocumentError(401, "STALE_TICKET");
      previous.current = {
        ticketId: ticket.ticketId,
        globalAclEpoch: ticket.globalAclEpoch,
        userAclEpoch: ticket.userAclEpoch,
      };
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        subscribe(ticket, signal, revoked, drop, resolve, ticket.collab?.engine === "yjs");
      });
      requireActive(ticket, signal);
      const launch = await enterCollab(ref, ticket, signal);
      ticket = launch.ticket;
      const clientApi = client(ref, ticket, signal, error);
      if (!alive() || !slot.current) return;
      connect(clientApi);
      const fresh = async () => {
        const next = await issue(
          { ...ref, docId: ticket.docId, revisionId: ticket.revisionId },
          signal,
          "read",
        );
        requireActive(ticket, signal);
        if (!next.canDownload || next.revisionId !== ticket.revisionId)
          throw new DocumentError(403, "DOWNLOAD_DENIED");
        return next;
      };
      const handle = await editors.mount(slot.current, ticket, {
        bootstrap: launch.bootstrap,
        onShadowReview(id) {
          if (!alive() || ticket.collab?.engine !== "office" || ticket.derivedPerm !== "edit")
            return;
          const path = ticket.collab.sessionUrl;
          const request = (confirm: boolean) =>
            requestCollab(ticket, path, signal, ref, { id, confirm });
          void request(false)
            .then((data) => {
              if (!alive() || data.id !== id) return;
              review({
                id,
                parentLabel: "父快照",
                candidateLabel: "候选版本",
                parentText: data.parentText,
                candidateText: data.candidateText,
                closed: data.closed === true,
                expired: data.expired !== false,
                onRedo: () => review(undefined),
                onConfirm: () => {
                  void request(true)
                    .then(() => {
                      if (alive()) reopen();
                    })
                    .catch(error);
                },
              });
            })
            .catch(error);
        },
        signal,
        onError: error,
        onPreviewResult(result) {
          if (!alive() || lock.current) return;
          if (!ticket.canDownload || !ticket.canShare || !space) {
            notify("当前文档未获授权加入对话草稿。");
            return;
          }
          notify("");
          choose("");
          setOutput(result);
        },
        onReadOnlyPreview() {
          if (alive()) {
            setOutput(undefined);
            choose("");
            readOnly(true);
          }
        },
        onFallback: () => {
          if (alive()) {
            readOnly(true);
            connect(
              client(
                ref,
                { ...ticket, derivedPerm: "read", saveUrl: undefined, canAiPropose: false },
                signal,
                error,
              ),
            );
          }
        },
        onSource(value) {
          if (alive()) sourceText(value);
        },
        onAuthRevoked: revoked,
        onCollabFreeze: () => {
          if (alive()) drop();
        },
        onCollabRevoked: (e) => {
          if (alive()) revoked({ ...e, reason: "权限变更" });
        },
        onCollabRefresh: async (e) => {
          if (alive()) revoked({ ...e, reason: "权限变更" });
        },
        onDirtyChange: (v) => {
          if (alive()) change(v);
        },
        onSelectionChange: (anchor, excerpt) => {
          if (alive()) select(anchor ? { anchor, excerpt } : undefined);
        },
        onSaveRequested: () => onSave.current(),
        renewMedia: () =>
          issue({ ...ref, docId: ticket.docId, revisionId: ticket.revisionId }, signal, "read"),
        onExport: async (data, fileName) => {
          try {
            await fresh();
            if (alive()) downloadBlob(data, fileName);
          } catch (e) {
            error(e);
            throw e;
          }
        },
      });
      if (!alive()) {
        handle.dispose();
        return;
      }
      session.current = handle;
      if (autoRecoveringRef.current) {
        autoRecoveringRef.current = false;
        notify(AUTO_RECOVERED_NOTICE);
      }
      if (editors.resolve(ticket)?.capabilities.includes("comment")) {
        try {
          const { annotations: notes } = await clientApi.annotations<{
            annotations: Annotation[];
          }>();
          if (alive() && Array.isArray(notes)) {
            setNotes(notes);
            handle.updateAnnotations?.(notes);
          }
        } catch (e) {
          if (e instanceof DocumentError && [401, 403, 422].includes(e.status)) throw e;
          if (alive()) notify("未能加载批注，请重新打开文档。");
        }
      }
    }
    void start().catch(error);
    return () => {
      clearOnlineTimer();
      op.cancel();
      session.current?.dispose();
      session.current = null;
    };
  }, [
    attempt,
    url,
    docId,
    name,
    size,
    space,
    botId,
    conversationId,
    clearOnlineTimer,
    drop,
    handleError,
    reopen,
    revoked,
  ]);
  useLayoutEffect(() => {
    if (panel) closePanel.current?.focus();
  }, [panel]);
  function hide() {
    show(undefined);
    trigger.current?.focus();
  }
  function dismiss() {
    if (confirm) {
      ask(null);
      return;
    }
    if (merge) {
      compare(undefined);
      trigger.current?.focus();
      return;
    }
    if (tools) {
      openTools(false);
      return;
    }
    if (panel) {
      hide();
      return;
    }
    if (dirty) {
      ask("close");
      return;
    }
    finish();
  }
  function finish() {
    reset();
    close();
    if (!isPane && !opener?.isConnected && list?.isConnected) {
      list.tabIndex = -1;
      list.focus();
    }
  }
  function requestExpandModal() {
    if (!onExpandModal) return;
    openTools(false);
    if (dirty) {
      ask("expand");
      return;
    }
    reset();
    onExpandModal();
  }
  function requestBackToDetails() {
    const handler = onBackToDetails ?? close;
    openTools(false);
    if (dirty) {
      ask("details");
      return;
    }
    reset();
    handler();
  }
  function confirmDiscard() {
    const action = confirm;
    if (action === "expand" && onExpandModal) {
      reset();
      onExpandModal();
      return;
    }
    if (action === "details" && onBackToDetails) {
      reset();
      onBackToDetails();
      return;
    }
    finish();
  }
  async function run(job: () => Promise<void>, reload = false, local?: SavePayload) {
    if (!api || !t || lock.current || api.signal.aborted) return;
    lock.current = true;
    wait(true);
    notify("");
    try {
      requireActive(t, api.signal);
      await job();
      requireActive(t, api.signal);
      if (reload) reopen();
    } catch (e) {
      if (api.signal.aborted) return;
      if (e instanceof DocumentError && e.conflict && e.conflict.docId === t.docId) {
        const conflict = e.conflict;
        show(undefined);
        compare({ conflict, local });
        if (
          local &&
          conflict.baseRevision.revisionId === local.baseRevisionId &&
          conflict.baseRevision.etag === local.baseEtag
        ) {
          try {
            const latest = await issue(
              { ...file, docId: t.docId, revisionId: conflict.currentRevision.revisionId },
              api.signal,
              "read",
            );
            if (latest.etag !== conflict.currentRevision.etag)
              throw new DocumentError(409, "CHANGED");
            const body = await (await stream(latest, api.signal, latest.contentUrl)).text();
            requireActive(t, api.signal);
            if (!api.signal.aborted) compare({ conflict, local, latest: body });
          } catch (error) {
            if (!api.signal.aborted) handleError(error);
          }
        }
      } else if (e instanceof DocumentError && [401, 403, 422].includes(e.status)) handleError(e);
      else notify(e instanceof DocumentError ? e.message : "操作未完成，请稍后重试。");
    } finally {
      if (!api.signal.aborted) {
        lock.current = false;
        wait(false);
      }
    }
  }
  async function save() {
    if (!api || !dirty || !writable || merge || pending) return;
    try {
      const data = await session.current?.getPendingSavePayload();
      if (data) await run(() => api.save(data), true, data);
    } catch (e) {
      if (!api.signal.aborted) handleError(e);
    }
  }
  useLayoutEffect(() => {
    onSave.current = save;
  });
  function download() {
    if (!t?.canDownload || !api || pending || lock.current) return;
    void run(async () => {
      let phase = "授权";
      try {
        const picker = (
          window as Window & {
            showSaveFilePicker?: (options: {
              suggestedName: string;
            }) => Promise<FileSystemFileHandle>;
          }
        ).showSaveFilePicker;
        flushSync(() => setTransfer({ text: picker ? "请选择保存位置…" : "已开始下载" }));
        phase = "选择保存位置";
        const handle = picker
          ? await picker.call(window, { suggestedName: t.fileName })
          : undefined;
        requireActive(t, api.signal);
        phase = "授权";
        if (handle) setTransfer({ text: "正在准备下载…" });
        const next = await issue(
          { ...file, docId: t.docId, revisionId: t.revisionId },
          api.signal,
          "read",
        );
        if (!next.canDownload || next.docId !== t.docId || next.revisionId !== t.revisionId)
          throw new DocumentError(403, "DOWNLOAD_DENIED");
        phase = "下载";
        const data = await (await stream(next, api.signal, next.contentUrl)).blob();
        requireActive(next, api.signal);
        requireActive(t, api.signal);
        if (data.size !== next.sizeBytes) throw new Error("Incomplete download");
        if (handle) {
          phase = "保存";
          setTransfer({ text: "正在保存文件…" });
          const writer = await handle.createWritable();
          try {
            await writer.write(data);
            requireActive(next, api.signal);
            requireActive(t, api.signal);
            await writer.close();
          } catch (err) {
            if (!writer.locked) await writer.abort();
            throw err;
          }
        } else downloadBlob(data, t.fileName);
        if (!api.signal.aborted)
          setTransfer({ text: handle ? "已保存文件" : "已开始下载", done: true });
      } catch (err) {
        if (api.signal.aborted) return;
        if (err instanceof DocumentError && [401, 403, 422].includes(err.status)) throw err;
        if (err instanceof DOMException && err.name === "AbortError") {
          setTransfer({ text: "已取消保存", done: true });
          return;
        }
        const text =
          phase === "下载"
            ? "下载未完成，请检查网络连接。"
            : phase === "授权"
              ? "无法获取下载权限，请重试。"
              : "无法保存文件，请检查保存位置和写入权限。";
        setTransfer({ text, failed: true });
      }
    });
  }
  const nav = (key: Panel, Icon: typeof History, wide = false) => (
    <Button
      variant="ghost"
      className={wide ? "doc-wide" : ""}
      aria-label={labels[key]}
      title={labels[key]}
      aria-pressed={panel === key}
      size={key === "ai" || key === "history" ? "default" : "icon"}
      onClick={(e) => {
        openTools(false);
        if (panel === key) {
          hide();
          return;
        }
        if (!panel) trigger.current = e.currentTarget;
        show(key);
      }}
    >
      <Icon />
      {(key === "ai" || key === "history") && labels[key]}
    </Button>
  );
  const status = t?.isPinnedHistoricalRevision
    ? `历史锁版（第 ${t.revisionNo} 版）`
    : `当前最新版 · 第 ${t?.revisionNo} 版`;
  const permission =
    fallback || t?.isPinnedHistoricalRevision
      ? "只读"
      : t &&
        (t.ext === "pdf" && t.derivedPerm === "edit"
          ? "可批注"
          : ({ edit: "可编辑", read: "只读", comment: "可批注" } as const)[t.derivedPerm]);
  const lineWidth = t && editors.resolve(t)?.id === "tiptap-doc-adapter" && (
    <fieldset aria-label="行宽" className="inline-flex rounded-lg bg-muted p-0.5">
      {(["标准", "宽屏"] as const).map((label, i) => (
        <Button
          key={label}
          size="sm"
          variant="ghost"
          aria-pressed={wide === (i === 1)}
          onClick={() => setWide(i === 1)}
        >
          {label}
        </Button>
      ))}
    </fieldset>
  );
  const compactTools = compact || isPane;
  const copyAction = source !== undefined && api && t?.canDownload && !dirty && (
    <Button
      variant="ghost"
      size="icon"
      className={compactTools ? "min-h-8 min-w-8" : ""}
      aria-label={copied ? "已复制" : "复制原文"}
      title="复制原文"
      onClick={() => {
        openTools(false);
        try {
          requireActive(t, api.signal);
          void copy(source);
        } catch (e) {
          handleError(e);
        }
      }}
    >
      <Copy />
    </Button>
  );
  const downloadAction = t?.canDownload && (
    <Button
      title="下载原件"
      aria-label="下载原件"
      variant="ghost"
      size="icon"
      className={compactTools ? "min-h-8 min-w-8" : ""}
      disabled={pending}
      onClick={() => {
        openTools(false);
        download();
      }}
    >
      <Download />
    </Button>
  );
  const fullscreenAction = !isPane && (
    <Button
      variant="ghost"
      size="icon"
      aria-label={full ? "退出全屏" : "全屏"}
      className={compact ? "min-h-8 min-w-8" : "doc-wide"}
      onClick={() => {
        openTools(false);
        toggle(!full);
      }}
    >
      {full ? <Minimize2 /> : <Maximize2 />}
    </Button>
  );
  const secondaryTools = t && (
    <>
      {copyAction}
      {nav("ai", Sparkles, !compactTools)}
      {lineWidth}
      {nav("history", History)}
      {downloadAction}
      {fullscreenAction}
      {nav("details", MoreHorizontal)}
    </>
  );
  const actions =
    t &&
    (compactTools ? (
      <div className="relative">
        <Button
          variant="ghost"
          className="min-h-8 min-w-8"
          aria-label="更多工具"
          aria-expanded={tools}
          onClick={() => openTools(!tools)}
        >
          <MoreHorizontal />
          更多工具
        </Button>
        {tools && (
          <div
            role="menu"
            aria-label="更多工具"
            className="absolute end-0 z-20 mt-1 grid min-w-44 gap-1 rounded-lg border bg-card p-2 shadow-md"
          >
            {secondaryTools}
          </div>
        )}
      </div>
    ) : (
      secondaryTools
    ));
  const titleText = t ? visibleLabel(t.fileName) : "文档预览";
  const badgeNode = t && (
    <span className="shrink-0 rounded-md bg-sidebar-accent px-2 py-1 text-label font-medium text-sidebar-accent-foreground">
      {permission}
    </span>
  );
  const subtitleText =
    t &&
    [
      sourceLabel,
      status,
      merge ? "版本冲突" : pending && !transfer ? "处理中…" : dirty ? "未保存" : null,
    ]
      .filter(Boolean)
      .join("　·　");
  const headerStatusNode = !merge && (
    <DownloadStatus
      testId="doc-host-download-status"
      text={transfer?.text}
      busy={pending}
      retry={transfer?.failed ? download : undefined}
      className="order-last flex basis-full justify-end lg:order-none lg:basis-auto"
    />
  );
  const actionControls = !merge && (
    <>
      {actions}
      {writable && dirty && (
        <Button
          disabled={pending}
          onClick={(e) => {
            trigger.current = e.currentTarget;
            void save();
          }}
        >
          {pending && !transfer ? "保存中…" : "保存新版本"}
        </Button>
      )}
    </>
  );
  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (
      isPane &&
      paneRef.current &&
      e.target instanceof Node &&
      !paneRef.current.contains(e.target)
    )
      return;
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "a" &&
      e.target instanceof Element &&
      !e.target.closest("input,textarea,[contenteditable=true],aside")
    ) {
      const body = slot.current?.querySelector(".ProseMirror,.cm-content,article,pre");
      if (body && t && api && !api.signal.aborted) {
        e.preventDefault();
        window.getSelection()?.selectAllChildren(body);
      }
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void save();
    }
  };
  const bodyContent = (
    <>
      <style>{style}</style>
      {copyFailed && source !== undefined && t?.canDownload && !dirty && (
        <Textarea
          aria-label="手动复制原文"
          readOnly
          value={source}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      {output && api && t && (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-body-sm">
          <span>
            {output.kind === "text"
              ? `第 ${output.page} 页文本${output.truncated ? "（已截断）" : ""}`
              : "当前截图"}
          </span>
          <OptionSelect
            aria-label="目标 AI 对话"
            value={selected?.value ?? ""}
            options={[
              {
                value: "",
                label: destinations.length ? "选择 AI 对话" : "请先打开同一空间的 AI 对话",
              },
              ...destinations,
            ]}
            onValueChange={choose}
          />
          <Button
            size="sm"
            disabled={!selected || pending}
            onClick={() => {
              void run(async () => {
                const added = await confirmPreviewDraft(
                  output,
                  target,
                  t,
                  file.space,
                  api.signal,
                  () =>
                    issue(
                      { ...file, docId: t.docId, revisionId: t.revisionId },
                      api.signal,
                      "read",
                    ),
                );
                if (!added) {
                  notify("草稿不可用，请重新选择对话。");
                  return;
                }
                setOutput(undefined);
                choose("");
                notify("已添加到对话草稿，尚未发送。");
              });
            }}
          >
            确认加入草稿
          </Button>
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOutput(undefined)}>
            取消
          </Button>
        </div>
      )}
      {message && (
        <p role="status" className="bg-muted px-5 py-2 text-body-sm">
          {message}
        </p>
      )}
      {confirm && (
        <div role="alert" className="flex flex-wrap items-center gap-3 bg-muted px-5 py-3">
          有未保存的修改，确定放弃吗？
          <Button variant="secondary" onClick={() => ask(null)}>
            继续编辑
          </Button>
          <Button onClick={confirmDiscard}>
            {confirm === "expand"
              ? "放弃并全屏查看"
              : confirm === "details"
                ? "放弃并返回详情"
                : "放弃并关闭"}
          </Button>
        </div>
      )}
      {failure && (
        <div role="alert" className="m-auto space-y-4 p-5 text-center">
          <p>{failure}</p>
          {reconnecting && (
            <p role="status" className="text-body-sm text-muted-foreground">
              网络已恢复，正在自动重新连接…
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                clearOnlineTimer();
                autoRecoveringRef.current = false;
                reopen(attempt.revisionId, attempt.mode);
              }}
            >
              重试
            </Button>
            <SpaLink
              to="/w/space/all"
              onClick={close}
              className="inline-flex items-center rounded-lg bg-secondary px-3 py-2 text-body-sm"
            >
              返回微盘
            </SpaLink>
            <SpaLink
              to="/w/workbench"
              onClick={close}
              className="inline-flex items-center rounded-lg px-3 py-2 text-body-sm hover:bg-muted"
            >
              返回工作台
            </SpaLink>
          </div>
        </div>
      )}
      {!t && !failure && (
        <p role="status" className="m-auto">
          正在核验文档权限…
        </p>
      )}
      {shadow && t && (
        <Suspense fallback={null}>
          <ShadowReview key={shadow.id} {...shadow} />
        </Suspense>
      )}
      {merge && api && (
        <ConflictMergeModal
          key={merge.conflict.currentRevision.revisionId + String(merge.latest !== undefined)}
          merge={merge}
          pending={pending}
          back={() => compare(undefined)}
          reload={() => reopen()}
          submit={(payload) => void run(() => api.saveMerged(payload), true, payload)}
        />
      )}
      <div
        className="relative flex min-h-0 flex-1 overflow-hidden"
        style={{ display: !t || merge || shadow ? "none" : undefined }}
      >
        <div
          ref={slot}
          tabIndex={-1}
          data-doc-reader=""
          data-line-width={wide ? "wide" : "standard"}
          style={{ "--doc-line-width": wide ? "none" : "920px" } as React.CSSProperties}
          inert={pending || !!merge || Boolean(confirm)}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        />
        {panel && api && t && (
          <aside
            aria-label={labels[panel]}
            className="doc-drawer z-10 flex w-[340px] shrink-0 flex-col border-s bg-card text-body-sm"
          >
            <div className="flex items-center justify-between px-5 pt-3">
              <h2 className="text-heading3 font-semibold">{labels[panel]}</h2>
              <Button
                size="icon"
                variant="ghost"
                ref={closePanel}
                onClick={hide}
                aria-label="关闭侧栏"
              >
                <X />
              </Button>
            </div>
            <div className="doc-scroll p-5">
              {panel === "ai" ? (
                <AiCollabSidebar
                  api={api}
                  annotations={annotations}
                  selection={selection}
                  update={(notes) => {
                    setNotes(notes);
                    session.current?.updateAnnotations?.(notes);
                  }}
                  highlight={(a) => {
                    session.current?.highlightAnchor(a);
                    if (window.innerWidth <= 700 || isPane) hide();
                  }}
                  run={run}
                  pending={pending}
                  dirty={dirty}
                />
              ) : panel === "details" ? (
                <div className="space-y-4">
                  <p>{sourceLabel}</p>
                  <p>{status}</p>
                  <div className="flex flex-wrap gap-2">{nav("ai", Sparkles)}</div>
                  <Button variant="ghost" onClick={() => show("refs")}>
                    <Link2 />
                    文档引用
                  </Button>
                  {t.canDownload && (
                    <Button variant="ghost" disabled={pending} onClick={download}>
                      <Download />
                      下载原件
                    </Button>
                  )}
                </div>
              ) : (
                <RevisionHistoryDrawer
                  key={panel}
                  api={api}
                  run={run}
                  dirty={dirty}
                  pending={pending}
                  references={panel === "refs"}
                  open={(id) => reopen(id)}
                />
              )}
            </div>
          </aside>
        )}
      </div>
    </>
  );
  if (isPane) {
    return (
      <section
        ref={paneRef}
        data-testid="doc-host"
        data-doc-surface="pane"
        aria-label={titleText}
        onKeyDown={handleKeyDown}
        className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-dialog text-foreground"
      >
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <FileText className="size-4 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5 text-body font-semibold">
                <span className="min-w-0 truncate" title={titleText}>
                  {titleText}
                </span>
                {badgeNode}
              </div>
              {subtitleText && (
                <p className="mt-0.5 truncate text-caption text-muted-foreground">{subtitleText}</p>
              )}
            </div>
          </div>
          {headerStatusNode}
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {actionControls}
            {onBackToDetails && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="doc-pane-back-details"
                aria-label="切回助手详情"
                title="切回助手详情"
                onClick={requestBackToDetails}
              >
                <PanelRight className="size-4" />
                切回助手详情
              </Button>
            )}
            {onExpandModal && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-testid="doc-pane-expand-modal"
                aria-label="全屏查看"
                title="全屏查看"
                onClick={requestExpandModal}
              >
                <Maximize2 />
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="doc-pane-close"
              aria-label="关闭分屏"
              title="关闭分屏"
              onClick={dismiss}
            >
              <X />
            </Button>
          </div>
        </header>
        <div
          data-modal-body=""
          className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
        >
          {bodyContent}
        </div>
      </section>
    );
  }
  return (
    <TorchlingModal
      testId="doc-host"
      layout="reader"
      size={wide ? "wide" : "xl"}
      fullScreen={compact || full}
      returnFocus={returnFocus}
      title={titleText}
      icon={<FileText className="doc-wide text-primary" />}
      badge={badgeNode}
      subtitle={subtitleText}
      closeLabel="关闭预览"
      onClose={dismiss}
      onKeyDown={handleKeyDown}
      headerStatus={headerStatusNode}
      actions={actionControls}
    >
      {bodyContent}
    </TorchlingModal>
  );
}
