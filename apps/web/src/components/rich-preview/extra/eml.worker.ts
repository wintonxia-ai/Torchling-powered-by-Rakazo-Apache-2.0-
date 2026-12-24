export const MAX_EML_BYTES = 8 * 1024 * 1024;
const MAX_HEADER = 64 * 1024;
const MAX_DEPTH = 8;
const MAX_PARTS = 128;

export type MailPreview = {
  from: string;
  to: string;
  subject: string;
  date: string;
  text: string;
  htmlOnly: boolean;
  attachments: string[];
  note: string;
};

type Headers = Record<string, string>;

function fail(message: string): never {
  throw Error(message);
}

function decodeBytes(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

function splitHeadBody(raw: string) {
  const idx = raw.search(/\r?\n\r?\n/);
  if (idx < 0) fail("邮件缺少头部分隔");
  const head = raw.slice(0, idx);
  if (head.length > MAX_HEADER) fail("邮件头超过 64 KiB");
  return { head, body: raw.slice(idx).replace(/^\r?\n\r?\n/, "") };
}

function parseHeaders(head: string): Headers {
  const headers: Headers = {};
  const unfolded = head.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at <= 0) continue;
    const key = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    headers[key] = headers[key] ? `${headers[key]} ${value}` : value;
  }
  if (!headers.from && !headers.subject && !headers["content-type"] && !headers["mime-version"]) {
    fail("不是有效的邮件头");
  }
  return headers;
}

function decodeQp(input: string) {
  return input
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
}

function decodeBody(body: string, encoding: string) {
  const enc = encoding.toLowerCase();
  if (enc === "base64") {
    const clean = body.replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return decodeBytes(bytes);
  }
  if (enc === "quoted-printable") return decodeQp(body);
  return body;
}

function filenameOf(headers: Headers) {
  const disp = headers["content-disposition"] ?? "";
  const type = headers["content-type"] ?? "";
  const star = /filename\*\s*=\s*([^;]+)/i.exec(disp)?.[1];
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(disp);
  const name = /name\s*=\s*"([^"]+)"|name\s*=\s*([^;]+)/i.exec(type);
  const raw = star || plain?.[1] || plain?.[2] || name?.[1] || name?.[2] || "";
  return raw
    .replace(/^UTF-8''/i, "")
    .trim()
    .slice(0, 160);
}

function walk(
  raw: string,
  depth: number,
  state: { parts: number; text: string; html: boolean; attachments: string[] },
) {
  if (depth > MAX_DEPTH) fail("MIME 层数超过 8");
  if (++state.parts > MAX_PARTS) fail("MIME 段数超过 128");
  const { head, body } = splitHeadBody(
    raw.includes(":") ? raw : `Content-Type: text/plain\r\n\r\n${raw}`,
  );
  const headers = parseHeaders(head);
  const type = (headers["content-type"] ?? "text/plain").toLowerCase();
  const encoding = headers["content-transfer-encoding"] ?? "7bit";
  if (type.startsWith("multipart/")) {
    const boundary = /boundary="?([^";]+)"?/i.exec(headers["content-type"] ?? "")?.[1];
    if (!boundary) fail("multipart 缺少 boundary");
    const chunks = body.split(`--${boundary}`);
    for (const chunk of chunks) {
      const part = chunk.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      if (!part || part === "--" || part.startsWith("--")) continue;
      walk(part, depth + 1, state);
    }
    return;
  }
  const name = filenameOf(headers);
  if (name || /attachment/i.test(headers["content-disposition"] ?? "")) {
    if (name) state.attachments.push(name);
    return;
  }
  if (type.startsWith("text/plain")) {
    const decoded = decodeBody(body, encoding).replace(/\0/g, "");
    state.text = state.text ? `${state.text}\n${decoded}` : decoded;
    return;
  }
  if (type.startsWith("text/html")) {
    state.html = true;
    return;
  }
}

export function parseEml(input: ArrayBuffer | Uint8Array): MailPreview {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!bytes.length || bytes.length > MAX_EML_BYTES) fail("邮件为空或超过 8 MiB");
  const raw = decodeBytes(bytes);
  const { head } = splitHeadBody(raw);
  const headers = parseHeaders(head);
  const state = { parts: 0, text: "", html: false, attachments: [] as string[] };
  walk(raw, 0, state);
  const htmlOnly = !state.text.trim() && state.html;
  return {
    from: headers.from ?? "未标注",
    to: headers.to ?? "未标注",
    subject: headers.subject ?? "未标注",
    date: headers.date ?? "未标注",
    text: htmlOnly ? "" : state.text.slice(0, 262_144),
    htmlOnly,
    attachments: state.attachments.slice(0, 128),
    note: htmlOnly
      ? "此邮件仅含 HTML，已降级为元数据。不会渲染 HTML、远程图片或外链。"
      : "仅显示元数据、纯文本与附件名。不会访问远程图片或外链。",
  };
}

export function formatMail(mail: MailPreview) {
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

function inWorker() {
  return (
    typeof document === "undefined" &&
    typeof self !== "undefined" &&
    typeof self.postMessage === "function"
  );
}

if (inWorker()) {
  self.onmessage = (event: MessageEvent<{ bytes: ArrayBuffer }>) => {
    try {
      self.postMessage({ mail: parseEml(event.data.bytes) });
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法解析此邮件";
      self.postMessage({ error: /^[\u4e00-\u9fff]/u.test(message) ? message : "无法解析此邮件" });
    }
  };
}
