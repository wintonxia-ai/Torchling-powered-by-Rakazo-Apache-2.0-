import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { inferAttachmentMimeType } from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  Textarea,
} from "@rakazo/ui-web";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

type UploadTask = {
  file: File;
  controller: AbortController;
  clientNonce: string;
  progress: number;
  failed: boolean;
};

function readFileWithProgress(
  file: File,
  onProgress: (ratio: number) => void,
  signal: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => {
      reader.abort();
    };
    signal.addEventListener("abort", abort, { once: true });
    const cleanup = () => signal.removeEventListener("abort", abort);
    reader.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    reader.onload = () => {
      cleanup();
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.includes(",") ? (result.split(",")[1] ?? "") : result);
    };
    reader.onerror = () => {
      cleanup();
      reject(reader.error ?? new Error("Failed to read file"));
    };
    reader.onabort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    reader.readAsDataURL(file);
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

function markdownName(title: string): string {
  const base = title.trim().replace(/[\\/]/g, "-").slice(0, 190);
  if (!base) return "";
  return base.toLowerCase().endsWith(".md") ? base : `${base}.md`;
}

/**
 * Space artifact toolbar: upload a local file (with progress, cancel and
 * retained error/retry) or author a new Markdown document in place. Both use
 * the existing artifacts.create pipeline bound to the current space.
 */
export function ArtifactsToolbar({ bots }: { bots: readonly Bot[] }) {
  const { t } = useLingui();
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const uploadRef = useRef<HTMLInputElement>(null);
  const docNonceRef = useRef<{ key: string; nonce: string } | null>(null);
  const [task, setTask] = useState<UploadTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [docOpen, setDocOpen] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [docBody, setDocBody] = useState("");
  const ownerBot = bots[0];

  function updateTask(controller: AbortController, patch: (current: UploadTask) => UploadTask) {
    setTask((current) => (current && current.controller === controller ? patch(current) : current));
  }

  async function startUpload(file: File, existingNonce?: string) {
    if (!ownerBot) {
      setError(t`当前空间暂无可归属的 Bot，无法上传。`);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setTask(null);
      setError(t`单个文件不能超过 10MB。`);
      return;
    }
    const controller = new AbortController();
    // Retrying the same file reuses its nonce so a committed request that
    // merely lost its response is replayed instead of creating a duplicate.
    const clientNonce = existingNonce ?? `space-upload:${crypto.randomUUID()}`;
    setTask({ file, controller, clientNonce, progress: 0, failed: false });
    setError(null);
    try {
      const contentBase64 = await readFileWithProgress(
        file,
        (ratio) => {
          updateTask(controller, (current) => ({
            ...current,
            progress: Math.min(60, Math.round(ratio * 60)),
          }));
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      updateTask(controller, (current) => ({ ...current, progress: 70 }));
      const mimeType =
        inferAttachmentMimeType(file.name, file.type) || file.type || "application/octet-stream";
      await rpc.artifacts.create(
        {
          botId: ownerBot.id,
          name: file.name,
          mimeType,
          contentBase64,
          clientNonce,
        },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      updateTask(controller, (current) => ({ ...current, progress: 100 }));
      await queryClient.invalidateQueries({ queryKey: queries.artifacts.listSpace.key() });
      setTask((current) => (current?.controller === controller ? null : current));
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(errorText(failure, t`上传失败，请保留文件后重试。`));
      updateTask(controller, (current) => ({ ...current, failed: true }));
    }
  }

  function cancelUpload() {
    task?.controller.abort();
    setTask(null);
    setError(null);
    // If the request reached the server before the abort, surface it on refresh.
    void queryClient.invalidateQueries({ queryKey: queries.artifacts.listSpace.key() });
  }

  function documentNonce(title: string, body: string): string {
    const key = `${title}\u0000${body}`;
    if (docNonceRef.current?.key !== key) {
      docNonceRef.current = { key, nonce: `space-doc:${crypto.randomUUID()}` };
    }
    return docNonceRef.current.nonce;
  }

  const saveDocument = useSave<void, unknown>({
    save: async (_input, saveRpc) => {
      const name = markdownName(docTitle);
      if (!ownerBot) throw new Error(t`当前空间暂无可归属的 Bot。`);
      if (!name) throw new Error(t`请填写文档标题。`);
      if (!docBody.trim()) throw new Error(t`请填写 Markdown 正文。`);
      const size = new TextEncoder().encode(docBody).length;
      if (size > MAX_UPLOAD_BYTES) throw new Error(t`单个文档不能超过 10MB。`);
      return saveRpc.artifacts.create({
        botId: ownerBot.id,
        name,
        mimeType: "text/markdown",
        contentBase64: utf8ToBase64(docBody),
        clientNonce: documentNonce(docTitle, docBody),
      });
    },
    stale: [queries.artifacts.listSpace.key()],
    failed: t`新建文档失败，请重试。`,
    onSaved: () => {
      docNonceRef.current = null;
      setDocOpen(false);
      setDocTitle("");
      setDocBody("");
    },
  });

  function openDocument() {
    docNonceRef.current = null;
    setDocTitle("");
    setDocBody("");
    saveDocument.reset();
    setDocOpen(true);
  }

  return (
    <div className="app-no-drag flex flex-wrap items-center gap-2">
      <input
        ref={uploadRef}
        type="file"
        aria-label={t`选择要上传的文件`}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void startUpload(file);
        }}
      />
      <Button
        variant="secondary"
        size="sm"
        disabled={!ownerBot || Boolean(task && !task.failed)}
        onClick={() => uploadRef.current?.click()}
      >
        {t`上传文件`}
      </Button>
      <Button variant="secondary" size="sm" disabled={!ownerBot} onClick={openDocument}>
        {t`新建文档`}
      </Button>
      {task ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-body-sm">
          <span className="max-w-36 truncate">{task.file.name}</span>
          <div
            role="progressbar"
            aria-label={t`上传进度`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={task.progress}
            className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-tone-jade"
              style={{ width: `${task.progress}%` }}
            />
          </div>
          {task.failed ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void startUpload(task.file, task.clientNonce)}
            >
              {t`重试`}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={cancelUpload}>
            {t`取消`}
          </Button>
        </div>
      ) : null}
      {error ? (
        <span className="flex items-center gap-1">
          <Notice tone="error" className="py-1.5">
            {error}
          </Notice>
          <Button size="sm" variant="ghost" onClick={() => setError(null)}>
            {t`关闭`}
          </Button>
        </span>
      ) : null}
      <Dialog
        open={docOpen}
        onOpenChange={(open) => {
          if (!open && saveDocument.pending) return;
          if (!open) saveDocument.reset();
          setDocOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t`新建 Markdown 文档`}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (saveDocument.pending || !docTitle.trim() || !docBody.trim() || !ownerBot) return;
              saveDocument.run();
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="artifact-document-title">{t`文档标题`}</FieldLabel>
                <Input
                  id="artifact-document-title"
                  aria-label={t`文档标题`}
                  value={docTitle}
                  maxLength={190}
                  disabled={saveDocument.pending}
                  onChange={(event) => setDocTitle(event.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="artifact-document-body">{t`Markdown 正文`}</FieldLabel>
                <Textarea
                  id="artifact-document-body"
                  aria-label={t`Markdown 正文`}
                  value={docBody}
                  rows={10}
                  disabled={saveDocument.pending}
                  onChange={(event) => setDocBody(event.target.value)}
                  required
                />
              </Field>
            </FieldGroup>
            {saveDocument.error ? <FieldError>{errorText(saveDocument.error)}</FieldError> : null}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={saveDocument.pending}
                onClick={() => {
                  docNonceRef.current = null;
                  saveDocument.reset();
                  setDocOpen(false);
                }}
              >
                {t`取消`}
              </Button>
              <Button
                type="submit"
                disabled={saveDocument.pending || !docTitle.trim() || !docBody.trim() || !ownerBot}
              >
                {t`创建文档`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
