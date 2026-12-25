import { bestEffort } from "@rakazo/logging/best-effort";
import { Button } from "@rakazo/ui-web";
import { Check, FileText, Pause, Play, RotateCw, Upload, X } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileDropOverlay, fileSize } from "../rich-preview/FileDropOverlay";
import { useFileDropZone } from "../rich-preview/useFileDropZone";
import { issue, requireActive, stream } from "./api";
import type { FileReference } from "./types";
import { visibleLabel } from "./types";
import { blockedUploadMessage, blockedUploadName } from "./upload-guard";

const MiB = 1048576;
const endpoint = "/api/v1/torchling/documents/uploads";
export type UploadTarget = {
  ownerKind:
    | "direct_dialogue"
    | "group_chat"
    | "bot_knowledge"
    | "enterprise_standard"
    | "private_disk"
    | "project_disk"
    | "company_disk"
    | "ai_org_disk";
  ownerObjectId: string;
  parent?: string | null;
  conversationId?: string;
  botId?: string;
  space?: string | null;
  actor?: string | null;
};
type Receipt = { docId: string; revisionId?: string };
type Session = {
  uploadId: string;
  status: string;
  fileName: string;
  expectedSizeBytes: number;
  expectedSha256: string;
  chunkSizeBytes: number;
  totalChunks: number;
  receivedChunks: number[];
  expiresAt: string;
  docId?: string;
  dedupMatchedDocId?: string | null;
};
export function chunkPlan(bytes: number, preferred = 8 * MiB) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 512 * MiB)
    throw new RangeError("文件为空或超过 512 MiB");
  const chunkSizeBytes = Math.min(16 * MiB, Math.max(preferred, MiB / 2, Math.ceil(bytes / 1024)));
  return { chunkSizeBytes, totalChunks: Math.ceil(bytes / chunkSizeBytes) };
}
export async function digest(data: Blob) {
  const hash = await crypto.subtle.digest("SHA-256", await data.arrayBuffer());
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
}
class TransferError extends Error {}
async function send<T>(
  target: UploadTarget,
  signal: AbortSignal,
  path: string,
  body?: object,
  hash?: string,
) {
  signal.throwIfAborted();
  const headers = new Headers();
  if (target.space) headers.set("x-rakazo-space-id", target.space);
  if (hash) headers.set("x-chunk-sha256", hash);
  if (body) headers.set("content-type", hash ? "application/octet-stream" : "application/json");
  const response = await fetch(`${endpoint}/${path}`, {
    signal,
    headers,
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
    method: body ? "POST" : "GET",
    body: body instanceof Blob ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new TransferError(
      data?.error && /\p{Script=Han}/u.test(data.error)
        ? data.error
        : [401, 403].includes(response.status)
          ? "无权上传"
          : response.status === 422
            ? "文件校验失败"
            : response.status === 413
              ? "文件过大"
              : response.status === 400
                ? "文件名称无效或超过长度限制，请修改后重试。"
                : "传输中断",
    );
  }
  const result = response.status === 204 ? {} : await response.json();
  signal.throwIfAborted();
  return result as T;
}

type Phase =
  | "等待"
  | "校验中"
  | "上传中"
  | "已暂停"
  | "正在合并"
  | "已完成"
  | "取消中"
  | "取消失败"
  | "失败";
type Job = {
  file: File;
  id: string;
  uploadId?: string;
  reply?: string;
  sha?: string;
  controller?: AbortController;
  phase: Phase;
  progress: number;
  error?: string;
};
function sessionPath(job: Job) {
  if (!job.uploadId || !/^[\w-]+$/.test(job.uploadId)) throw new TransferError("上传凭据无效");
  return encodeURIComponent(job.uploadId);
}
export async function transfer(
  job: Job,
  target: UploadTarget,
  signal: AbortSignal,
  update: (phase: Phase, progress: number) => void,
): Promise<Receipt> {
  const { file } = job;
  const { chunkSizeBytes: preferredChunkSize } = chunkPlan(file.size);
  update("校验中", job.progress);
  job.sha ??= await digest(file);
  signal.throwIfAborted();
  const { ownerKind, ownerObjectId, conversationId, botId, parent } = target;
  const current = job.uploadId
    ? await send<Session>(target, signal, `${sessionPath(job)}/status`)
    : await send<Session>(target, signal, "init", {
        ownerKind,
        ownerObjectId,
        conversationId,
        botId,
        parent,
        replyTo: job.reply,
        fileName: file.name,
        expectedSizeBytes: file.size,
        expectedSha256: job.sha,
        preferredChunkSize,
        idempotencyKey: job.id,
      });
  if (job.uploadId && job.uploadId !== current.uploadId) throw new TransferError("上传会话已变化");
  job.uploadId = current.uploadId;
  const id = sessionPath(job);
  if (current.expectedSizeBytes !== file.size || current.expectedSha256 !== job.sha)
    throw new TransferError("文件已变化，请重新选择");
  if (current.status === "completed" && current.docId) return { docId: current.docId };
  const { chunkSizeBytes: size, totalChunks: count, receivedChunks } = current;
  const plan = chunkPlan(file.size, size);
  if (
    current.status !== "open" ||
    !(Date.parse(current.expiresAt) > Date.now()) ||
    !Number.isInteger(size) ||
    size !== plan.chunkSizeBytes ||
    count !== plan.totalChunks ||
    !Array.isArray(receivedChunks) ||
    receivedChunks.some((n) => !Number.isInteger(n) || n < 0 || n >= count)
  )
    throw new TransferError("会话无效，请重新选择");
  const received = new Set(receivedChunks);
  let done = 0;
  for (const i of received) done += Math.min(size, file.size - i * size);
  update("上传中", done / file.size);
  for (let i = 0; i < count; i++) {
    if (received.has(i)) continue;
    signal.throwIfAborted();
    const part = file.slice(i * size, Math.min(file.size, (i + 1) * size));
    if (part.size !== (i === count - 1 ? file.size - (count - 1) * size : size))
      throw new TransferError("分片长度不符");
    const hash = await digest(part);
    await send(target, signal, `${id}/chunks/${i}`, part, hash);
    done += part.size;
    update("上传中", done / file.size);
  }
  signal.throwIfAborted();
  update("正在合并", 1);
  const receipt = await send<Receipt>(target, signal, `${id}/complete`, {});
  if (!receipt.docId) throw new TransferError("未收到上传回执");
  return receipt;
}
type Picker = { choose: () => void; enabled: boolean; add: (files: File[]) => void };
const UploadContext = createContext<Picker | null>(null);
export function FileButton({
  label = "发送本地文件",
  text = false,
}: {
  label?: string;
  text?: boolean;
}) {
  const picker = useContext(UploadContext);
  return (
    <Button
      type="button"
      size={text ? "sm" : "icon-sm"}
      variant={text ? "secondary" : "ghost"}
      aria-label={label}
      title={label}
      disabled={!picker?.enabled}
      onClick={picker?.choose}
    >
      <Upload />
      {text && label}
    </Button>
  );
}
export function useResumablePicker() {
  return useContext(UploadContext);
}
type Props = {
  target: UploadTarget;
  label: string;
  enabled?: boolean;
  reply?: string;
  children?: ReactNode;
  className?: string;
  accept?: string;
  onUploaded: (receipt: Receipt, file: File, reply?: string) => void;
  onDenied?: () => void;
  publishSmall?: (file: File, signal: AbortSignal, id: string, reply?: string) => Promise<boolean>;
};
export function ResumableUploadBar(props: Props) {
  return <Queue key={JSON.stringify(props.target)} {...props} />;
}
function Queue({
  target,
  label,
  enabled = true,
  reply,
  children,
  className = "relative flex min-h-0 min-w-0 flex-1 flex-col",
  onUploaded,
  onDenied,
  publishSmall,
  accept,
}: Props) {
  const [items, setItems] = useState<Job[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const jobs = useRef(new Set<Job>());
  const active = useRef(false);
  const refresh = () => setItems([...jobs.current]);
  function abort(job: Job) {
    job.controller?.abort();
    if (job.uploadId && job.phase !== "已完成")
      return send(target, new AbortController().signal, `${sessionPath(job)}/abort`, {});
    return Promise.resolve();
  }
  useLayoutEffect(() => {
    const queue = jobs.current;
    return () => {
      for (const job of queue) bestEffort("取消旧目标分片", abort(job));
      queue.clear();
    };
  }, [target.ownerKind, target.ownerObjectId]);
  async function cancel(job: Job) {
    job.phase = job.phase === "已完成" ? "已完成" : "取消中";
    refresh();
    try {
      await abort(job);
      jobs.current.delete(job);
    } catch {
      job.phase = "取消失败";
    }
    refresh();
  }
  // Keep one whole-file WebCrypto digest in flight, even for a large batch.
  useEffect(() => {
    if (!enabled || active.current) return;
    const job = items.find((j) => j.phase === "等待");
    if (!job) return;
    const controller = new AbortController();
    const { signal } = controller;
    job.controller = controller;
    active.current = true;
    const small = publishSmall && job.file.size > 0 && job.file.size <= MiB / 2;
    const action = small
      ? publishSmall(job.file, signal, job.id, job.reply)
      : transfer(job, target, signal, (phase, progress) => {
          if (!signal.aborted) {
            Object.assign(job, { phase, progress });
            refresh();
          }
        });
    void action
      .then((result) => {
        if (signal.aborted) return;
        job.phase = "已完成";
        job.progress = 1;
        if (typeof result === "boolean") {
          if (!result) {
            job.phase = "失败";
            job.error = "无权发布";
          } else jobs.current.delete(job);
        } else {
          if (target.ownerKind === "direct_dialogue") jobs.current.delete(job);
          onUploaded(result, job.file, job.reply);
        }
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        job.phase = "失败";
        job.error =
          error instanceof TransferError || error instanceof RangeError
            ? error.message
            : "上传中断";
        if (job.error === "无权上传") onDenied?.();
      })
      .finally(() => {
        active.current = false;
        job.controller = undefined;
        refresh();
      });
  }, [items, enabled, target, onUploaded, onDenied]);
  useEffect(() => {
    if (!enabled)
      for (const job of jobs.current)
        if (job.controller && job.phase !== "正在合并") {
          job.controller.abort();
          job.phase = "已暂停";
          refresh();
        }
  }, [enabled]);
  const add = (files: File[]) => {
    if (!enabled) return;
    for (const file of files) {
      if (blockedUploadName(file.name)) {
        jobs.current.add({
          id: crypto.randomUUID(),
          file,
          reply,
          progress: 0,
          phase: "失败",
          error: blockedUploadMessage,
        });
        continue;
      }
      jobs.current.add({ id: crypto.randomUUID(), file, reply, progress: 0, phase: "等待" });
    }
    refresh();
  };
  const zone = useFileDropZone(add, enabled);
  return (
    <UploadContext.Provider value={{ choose: () => input.current?.click(), enabled, add }}>
      <div className={className} data-upload-target={label} {...zone.bindings}>
        {enabled && (
          <input
            hidden
            type="file"
            accept={accept}
            multiple
            aria-label="选择本地文件"
            disabled={!enabled}
            ref={input}
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        )}
        {children ?? <FileButton text label="上传文件" />}
        {items.length > 0 && (
          <ul
            aria-label="上传进度"
            className="max-h-56 shrink-0 divide-y divide-border overflow-auto border-t bg-dialog px-4"
          >
            {items.map((job) => {
              const { phase, file, progress } = job;
              const paused = phase === "已暂停",
                failed = phase === "失败",
                done = phase === "已完成",
                blocked = phase === "正在合并" || phase === "取消中";
              const action = failed ? "重试" : paused ? "继续上传" : "暂停上传";
              const Icon = failed ? RotateCw : paused ? Play : Pause;
              return (
                <li key={job.id} className="flex items-center gap-3 py-3 text-body-sm">
                  {done ? (
                    <Check className="size-4 text-primary" />
                  ) : (
                    <FileText className="size-4 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="min-w-0 truncate font-medium">
                        {visibleLabel(file.name)}
                      </span>
                      <span
                        className="shrink-0 text-label tabular-nums text-muted-foreground"
                        role="status"
                      >
                        {failed ? job.error : phase} · {fileSize(file.size)} ·{" "}
                        {Math.floor(progress * 100)}%
                      </span>
                    </div>
                    {!done && (
                      <progress
                        className="mt-2 block h-1 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
                        aria-label={visibleLabel(file.name)}
                        value={progress}
                        max={1}
                      />
                    )}
                  </div>
                  {!done && !blocked && phase !== "取消失败" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={!enabled}
                      aria-label={action}
                      title={action}
                      onClick={() => {
                        if (paused || failed) job.phase = "等待";
                        else {
                          job.controller?.abort();
                          job.phase = "已暂停";
                        }
                        refresh();
                      }}
                    >
                      <Icon />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={blocked}
                    aria-label={done ? "移除记录" : "取消上传"}
                    onClick={() => void cancel(job)}
                  >
                    <X />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {zone.dragging && <FileDropOverlay target={visibleLabel(label)} />}
      </div>
    </UploadContext.Provider>
  );
}

export function StartDraft({ content, title }: { content: string; title: string }) {
  const picker = useResumablePicker();
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() =>
          picker?.add([
            new File([content || `# ${title || "企业规范"}\n`], "规范草稿.md", {
              type: "text/markdown",
            }),
          ])
        }
      >
        打开起草
      </Button>
      <FileButton text label="导入底稿" />
    </div>
  );
}

export function useDraftDocument(
  userId: string | null,
  spaceId: string | undefined,
  onRead: (content: string) => void,
) {
  const [file, open] = useState<FileReference>();
  const read = useRef<AbortController | null>(null);
  useEffect(() => () => read.current?.abort(), [userId, spaceId]);
  const [sync, syncing] = useState(false),
    [readError, fail] = useState(false);
  async function syncDraft() {
    open(undefined);
    if (!file) return;
    const controller = new AbortController();
    read.current = controller;
    const { signal } = controller;
    syncing(true);
    fail(false);
    try {
      const ticket = await issue(file, signal, "read");
      if (!/^(md|txt)$/i.test(ticket.ext)) throw Error();
      const content = await (await stream(ticket, signal, ticket.contentUrl)).text();
      requireActive(ticket, signal);
      if (content.length > 32000) throw Error();
      onRead(content);
    } catch {
      if (!signal.aborted) fail(true);
    } finally {
      if (!signal.aborted) syncing(false);
    }
  }
  return { file, open, readError, fail, syncDraft, sync };
}

export function ExternalFileButton({
  upload,
  disabled,
}: {
  upload: (file: File) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        aria-label="选择上传文件"
        hidden
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen) upload(chosen);
        }}
      />
      <Button size="sm" disabled={disabled} onClick={() => input.current?.click()}>
        <Upload />
        上传
      </Button>
    </>
  );
}
