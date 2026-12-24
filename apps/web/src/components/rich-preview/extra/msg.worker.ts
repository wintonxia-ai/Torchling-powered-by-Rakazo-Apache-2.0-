import MsgReader from "@kenjiuno/msgreader";
import { Buffer } from "buffer";
import { listCfbNames } from "./project";

export const MAX_MSG_BYTES = 8 * 1024 * 1024;

export type MsgPreview = {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachments: string[];
  htmlOnly: boolean;
  note: string;
};

function inWorker() {
  return (
    typeof document === "undefined" &&
    typeof self !== "undefined" &&
    typeof self.postMessage === "function"
  );
}

function ensureBuffer() {
  if (!inWorker()) return;
  const g = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
  if (!g.Buffer) g.Buffer = Buffer;
}

function fail(message: string): never {
  throw Error(message);
}

export function inspectMsgContainer(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > MAX_MSG_BYTES) fail("MSG 为空或超过 8 MiB");
  const names = listCfbNames(bytes);
  const lower = names.map((n) => n.toLowerCase());
  if (!lower.some((n) => n.includes("__properties_version1.0") || n.includes("__substg1.0_"))) {
    fail("不是有效的 MSG 邮件");
  }
  if (lower.some((n) => /props\d+|var2data/i.test(n))) fail("此文件是项目而非邮件");
  return names;
}

export function parseMsg(input: ArrayBuffer | Uint8Array): MsgPreview {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  inspectMsgContainer(bytes);
  ensureBuffer();
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const reader = new MsgReader(copy);
  const data = reader.getFileData();
  if (data.error) fail("无法解析此 MSG");
  const attachments = (data.attachments ?? [])
    .filter((item) => !item.innerMsgContent)
    .map((item) => (item.fileName || item.fileNameShort || item.name || "").slice(0, 160))
    .filter(Boolean)
    .slice(0, 128);
  const text = (data.body ?? "").replace(/\0/g, "").slice(0, 262_144);
  const htmlOnly = !text.trim() && Boolean(data.bodyHtml || data.html || data.compressedRtf);
  return {
    from: data.senderName || data.senderEmail || "未标注",
    to:
      (data.recipients ?? [])
        .map((r) => r.name || r.email || "")
        .filter(Boolean)
        .join("、") || "未标注",
    subject: data.subject || "未标注",
    text: htmlOnly ? "" : text,
    attachments,
    htmlOnly,
    note: htmlOnly
      ? "缺少纯文本正文，仅显示元数据。不会解压 RTF、展开子邮件、提取附件或渲染 HTML。"
      : "仅显示元数据、纯文本与附件名。不会解压 RTF、展开子邮件或提取附件。",
  };
}

export function formatMsg(mail: MsgPreview) {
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

if (inWorker()) {
  self.onmessage = (event: MessageEvent<{ bytes: ArrayBuffer }>) => {
    try {
      self.postMessage({ mail: parseMsg(event.data.bytes) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法解析此 MSG";
      self.postMessage({ error: /^[\u4e00-\u9fff]/u.test(message) ? message : "无法解析此 MSG" });
    }
  };
}
