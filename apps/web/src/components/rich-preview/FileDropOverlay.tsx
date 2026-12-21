import { Button } from "@rakazo/ui-web";
import { Dot, FileText, RotateCw, Upload, UploadCloud, X } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useFileDropZone } from "./useFileDropZone";

export function FileDropOverlay({ target }: { target: string }) {
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-2 z-40 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-background/90 p-5 text-center backdrop-blur-sm"
    >
      <UploadCloud className="size-12" />
      <strong className="text-heading2">{target}</strong>
      <span className="text-body">
        松开上传文件 <Dot aria-hidden="true" className="inline size-4" /> 支持 Word / Excel / PDF /
        PPT / 视频 / 图片
      </span>
    </div>
  );
}
export const fileSize = (n: number) =>
  n < 1024
    ? n + " B"
    : n < 1048576
      ? Math.ceil(n / 1024) + " KB"
      : (n / 1048576).toFixed(1) + " MB";
type Item = { id: string; file: File; progress: number; error?: string; reply?: string };
type Target = {
  url: string;
  space?: string | null;
  target: string;
  enabled?: boolean;
  reply?: string;
  publish?: (file: File, signal: AbortSignal) => Promise<boolean>;
  onUploaded: () => void;
};
const Picker = createContext<{ choose: () => void; disabled: boolean } | null>(null);
export function useUploadPicker() {
  const picker = useContext(Picker);
  return picker && !picker.disabled ? picker.choose : undefined;
}
export function FileButton({
  label = "发送本地文件",
  text = false,
}: {
  label?: string;
  text?: boolean;
}) {
  const picker = useContext(Picker);
  if (!picker) return null;
  return (
    <Button
      type="button"
      size={text ? "sm" : "icon-sm"}
      variant={text ? "secondary" : "ghost"}
      aria-label={label}
      title={label}
      disabled={picker.disabled}
      onClick={picker.choose}
    >
      <Upload />
      {text && label}
    </Button>
  );
}
export function UploadZone({
  children,
  url,
  space,
  target,
  enabled = true,
  reply,
  publish,
  onUploaded,
  className = "relative flex min-h-0 min-w-0 flex-1 flex-col",
}: Target & { children: ReactNode; className?: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const requests = useRef(new Map<string, XMLHttpRequest | AbortController>());
  const scope = JSON.stringify([url, space]);
  useEffect(() => {
    const pending = requests.current;
    return () => {
      for (const x of pending.values()) x.abort();
      pending.clear();
      setItems([]);
    };
  }, [scope]);
  function cancel(id: string) {
    requests.current.get(id)?.abort();
    requests.current.delete(id);
    setItems((q) => q.filter((x) => x.id !== id));
  }
  function send(item: Item) {
    const { file, id } = item;
    const update = (change: Partial<Item>) =>
      setItems((q) => q.map((x) => (x.id === id ? { ...x, ...change } : x)));
    const max = /\.(mp4|webm|mov|ogg)$/i.test(file.name) ? 200 : 50;
    if (!file.size || file.size > max * 1048576) {
      update({ error: "文件为空或超过 " + max + " MB" });
      return;
    }
    update({ error: undefined, progress: 0 });
    if (publish) {
      const controller = new AbortController();
      requests.current.set(id, controller);
      void publish(file, controller.signal)
        .then((ok) => {
          if (controller.signal.aborted) return;
          requests.current.delete(id);
          if (ok) {
            cancel(id);
            onUploaded();
          } else update({ error: "权限已变化" });
        })
        .catch(() => {
          requests.current.delete(id);
          if (!controller.signal.aborted) update({ error: "发布失败" });
        });
      return;
    }
    const xhr = new XMLHttpRequest();
    requests.current.set(id, xhr);
    xhr.open("POST", url);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("x-request-id", id);
    if (item.reply) xhr.setRequestHeader("x-reply-to", item.reply);
    if (space) xhr.setRequestHeader("x-rakazo-space-id", space);
    xhr.upload.onprogress = (e) => update({ progress: Math.round((e.loaded * 100) / file.size) });
    xhr.onloadend = () => {
      if (requests.current.get(id) !== xhr) return;
      requests.current.delete(id);
      if (xhr.status === 200 || xhr.status === 201) {
        cancel(id);
        onUploaded();
      } else
        update({
          error: xhr.status === 403 ? "无权上传" : xhr.status === 400 ? "文件格式无效" : "上传失败",
        });
    };
    xhr.onabort = () => requests.current.delete(id);
    xhr.send(file);
  }
  function add(files: File[]) {
    if (!enabled) return;
    const batch = files.map((file) => ({ file, id: crypto.randomUUID(), progress: 0, reply }));
    setItems((q) => [...q, ...batch]);
    for (const item of batch) send(item);
  }
  const zone = useFileDropZone(add, enabled);
  return (
    <Picker.Provider value={{ choose: () => input.current?.click(), disabled: !enabled }}>
      <div className={className} data-upload-target={target} {...zone.bindings}>
        {enabled && (
          <input
            hidden
            type="file"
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
        {children}
        {items.length > 0 && (
          <div className="max-h-36 shrink-0 overflow-auto border-t bg-card p-2">
            {items.map((item) => (
              <div key={item.id} className="flex items-center gap-2 px-3 py-1 text-body-sm">
                <FileText className="size-4" />
                <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
                {fileSize(item.file.size)}
                {item.error ? (
                  <>
                    {item.error}
                    <Button
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                      aria-label="重传"
                      disabled={!enabled}
                      onClick={() => send(item)}
                    >
                      <RotateCw />
                    </Button>
                  </>
                ) : (
                  <progress aria-label="上传进度" value={item.progress} max={100} />
                )}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  type="button"
                  aria-label="取消上传"
                  onClick={() => cancel(item.id)}
                >
                  <X />
                </Button>
              </div>
            ))}
          </div>
        )}
        {zone.dragging && <FileDropOverlay target={target} />}
      </div>
    </Picker.Provider>
  );
}
