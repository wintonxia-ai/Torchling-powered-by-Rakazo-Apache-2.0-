import type { ByteSource, SandboxAdapter } from "@rakazo/contracts";
import type { SandboxTools } from "@rakazo/contracts/cad-preview";
import { openZip, readRange } from "../formats/zip-reader";
import { formatArchive, inspectArchive } from "./archive-header";
import type { MailPreview } from "./eml.worker";
import type { MsgPreview } from "./msg.worker";
import { formatProject, inspectProject } from "./project";
import { readVsdx, renderVsdx } from "./vsdx";

const VSDX_LIMIT = 32 * 1024 * 1024;
const LIMITS: Record<string, number> = {
  vsdx: VSDX_LIMIT,
  eml: 8 * 1024 * 1024,
  msg: 8 * 1024 * 1024,
  "7z": 200 * 1024 * 1024,
  rar: 200 * 1024 * 1024,
  mpp: 8 * 1024 * 1024,
};

function show(root: HTMLElement, text: string) {
  const pre = document.createElement("pre");
  pre.textContent = text;
  root.replaceChildren(pre);
}

function status(root: HTMLElement, text: string) {
  const p = document.createElement("p");
  p.setAttribute("role", "status");
  p.textContent = text;
  root.replaceChildren(p);
}

function formatMail(mail: MailPreview) {
  return [
    `发件人：${mail.from}`,
    `收件人：${mail.to}`,
    `主题：${mail.subject}`,
    `日期：${mail.date}`,
    mail.attachments.length ? `附件：${mail.attachments.join("、")}` : "附件：无",
    mail.note,
    mail.text,
  ]
    .filter(Boolean)
    .join("\n");
}

function formatMsg(mail: MsgPreview) {
  return [
    `发件人：${mail.from}`,
    `收件人：${mail.to}`,
    `主题：${mail.subject}`,
    mail.attachments.length ? `附件：${mail.attachments.join("、")}` : "附件：无",
    mail.note,
    mail.text,
  ]
    .filter(Boolean)
    .join("\n");
}

async function load(src: ByteSource, size: number, limit: number, signal: AbortSignal) {
  if (!Number.isSafeInteger(size) || size < 1 || size > limit)
    throw Error("文件为空或超过预览上限");
  return readRange(src, 0, Math.min(size, limit === 200 * 1024 * 1024 ? 32 : size), signal);
}

async function workerParse<T>(
  tools: SandboxTools | undefined,
  id: "eml-worker" | "msg-worker",
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<T | null> {
  if (!tools) return null;
  let script: ArrayBuffer;
  try {
    script = await tools.asset(id, signal);
  } catch {
    return null;
  }
  if (!script.byteLength) return null;
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  const worker = new Worker(url);
  try {
    return await new Promise<T>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker.onerror = () => reject(Error("邮件解析器不可用"));
      worker.onmessage = (event: MessageEvent<{ mail?: T; error?: string }>) => {
        if (event.data.error) reject(Error(event.data.error));
        else if (event.data.mail) resolve(event.data.mail);
        else reject(Error("邮件解析失败"));
      };
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      worker.postMessage({ bytes: copy }, [copy]);
    });
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

export const extra: SandboxAdapter = {
  id: "extra",
  async mount(root, meta, src, signal, _emit, tools?: SandboxTools) {
    signal.throwIfAborted();
    const ext = meta.ext.toLowerCase().replace(/^\./, "");
    const limit = LIMITS[ext];
    if (!limit) throw Error("暂不支持此扩展格式");
    const controller = new AbortController();
    const active = AbortSignal.any([signal, controller.signal]);
    function dispose() {
      controller.abort();
      root.replaceChildren();
      signal.removeEventListener("abort", dispose);
    }
    signal.addEventListener("abort", dispose, { once: true });
    try {
      if (ext === "7z" || ext === "rar") {
        const head = await readRange(src, 0, Math.min(meta.size, 32), active);
        const header = inspectArchive(ext, head, meta.size);
        if (header.damaged) throw Error(header.note);
        show(
          root,
          `${formatArchive(header)}${header.volume || header.encrypted ? `\n${header.volume ? "分卷归档。" : ""}${header.encrypted ? "加密归档。" : ""}` : ""}`,
        );
      } else if (ext === "mpp") {
        const bytes = await load(src, meta.size, limit, active);
        show(root, formatProject(inspectProject(bytes)));
      } else if (ext === "eml") {
        const bytes = await load(src, meta.size, limit, active);
        const mail = await workerParse<MailPreview>(tools, "eml-worker", bytes, active);
        if (!mail) {
          status(
            root,
            `邮件解析器未就绪。仅显示元数据：${meta.label || "未标注"}，${meta.size} 字节。`,
          );
        } else show(root, formatMail(mail));
      } else if (ext === "msg") {
        const bytes = await load(src, meta.size, limit, active);
        const mail = await workerParse<MsgPreview>(tools, "msg-worker", bytes, active);
        if (!mail) {
          status(
            root,
            `邮件解析器未就绪。仅显示元数据：${meta.label || "未标注"}，${meta.size} 字节。`,
          );
        } else show(root, formatMsg(mail));
      } else if (ext === "vsdx") {
        if (!Number.isSafeInteger(meta.size) || meta.size < 1 || meta.size > VSDX_LIMIT) {
          throw Error("文件为空或超过预览上限");
        }
        const zip = openZip(src, meta.size, active);
        renderVsdx(root, await readVsdx(zip));
      }
      active.throwIfAborted();
      return dispose;
    } catch (error) {
      dispose();
      throw error;
    }
  },
};

export default extra;
