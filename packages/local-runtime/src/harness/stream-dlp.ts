import { Buffer } from "node:buffer";
import type { Delta, Progress } from "./session.js";

const MAX_OUTPUT = 524288;
const MAX_ITEMS = 2048;
const MAX_TAIL = 65536;
const marker = /\[H05-[A-Z0-9-]{1,48}\]\s*$/;
const beginKey = /-{2,10}\s*BEGIN\b[^\r\n-]{0,64}PRIVATE KEY/i;
const endKey = /-{2,10}\s*END\b[^\r\n-]{0,64}PRIVATE KEY\s*-{2,}/i;
const privateTag = /<(?:think|analysis|reasoning|tool_output|command_output)\b/i;
const fields =
  /(?:password|passwd|pwd|secret|api[_ -]?key|private[_ -]?key|access[_ -]?key|(?:access|refresh|auth|session|id)?[_ -]?token|authorization|session[_ -]?id|sid|jwt|bearer|credentials?|client[_ -]?secret|(?:set-)?cookie|database[_ -]?url|db[_ -]?(?:url|password)|connection[_ -]?string|(?:system|developer)[_ -]?(?:prompt|instructions)|(?:command|tool|terminal|shell)[_ -]?output|reasoning|thought|stdout|stderr|chain[_ -]?of[_ -]?thought|密码|口令|私钥|密钥|令牌|验证码|证件号|身份证号?|银行卡号?|手机号?|住址|家庭地址|护照号?)["']?\s*[:=]/i;
const rules: [string, RegExp][] = [
  ["private-key", beginKey],
  [
    "credential",
    /(?:(?<![a-z])sk[-_]|AKIA[A-Z0-9]{4}|ASIA[A-Z0-9]{12}|gh[pousr]_|github_pat_|xox[baprs]-|AIza[A-Za-z0-9_-]{12}|(?:Bearer|Basic)\s+\S)/i,
  ],
  ["session", /(?:eyJ[\w-]{0,512}\.|[\w-]{10,128}\.[\w-]{8,128}\.[\w-]{8})/],
  [
    "database",
    /(?:postgres(?:ql)?|mysql(?:\+\w+)?|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|oracle|sqlite):\/\/|[a-z]{1,16}:\/\/[^\s/@]{1,256}:[^\s/@]{1,256}@/i,
  ],
  ["field", fields],
  ["private", privateTag],
  [
    "identity",
    /(?:[1-9]\d{5}(?:19|20)\d{9}[\dx]|(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}|(?:\d[ -]?){16,19}|[\w.+-]{1,64}@[\w.-]{1,128}\.[a-z]{2,})/i,
  ],
];

function normalize(text: string) {
  return text.normalize("NFKC").replace(/\p{Cf}|\u034f|[\uFE00-\uFE0F]/gu, "");
}

// Decode only for detection. Never emit the decoded value or include it in errors.
function detectionText(raw: string) {
  let text = normalize(raw);
  for (let depth = 0; depth < 3; depth++) {
    const next = normalize(
      text.replace(
        /(?:%[\da-f]{2})+|\\u[\da-f]{4}|\\x[\da-f]{2}|&#(?:x[\da-f]{1,6}|\d{1,7});/gi,
        (part) => {
          if (part.startsWith("%"))
            return Buffer.from(part.replaceAll("%", ""), "hex").toString("utf8");
          if (part.startsWith("\\")) return String.fromCharCode(Number.parseInt(part.slice(2), 16));
          const hex = part[2]?.toLowerCase() === "x";
          return String.fromCodePoint(
            Math.min(0x10ffff, Number.parseInt(part.slice(hex ? 3 : 2), hex ? 16 : 10)),
          );
        },
      ),
    );
    if (next === text) return next;
    text = next;
  }
  return text;
}

function classify(text: string) {
  let hit: { index: number; category: string } | undefined;
  for (const [category, pattern] of rules) {
    const index = text.search(pattern);
    if (index >= 0 && (!hit || index < hit.index)) hit = { index, category };
  }
  return hit;
}

function inspect(text: string) {
  const direct = classify(text);
  if (direct?.index === 0) return direct;
  for (const token of text.matchAll(/[A-Za-z0-9+/_-]{12,}={0,2}/g)) {
    if (direct && direct.index <= token.index) break;
    const value = Buffer.from(token[0], "base64").toString("utf8");
    if (!value.includes("\uFFFD") && classify(detectionText(value))) {
      return { index: token.index, category: "encoded" };
    }
  }
  return direct;
}

type Item = { tail: string; privateKey: boolean; continued: boolean; blocked: boolean };

function record(item: Item, raw: string) {
  const text = detectionText(raw);
  const suffix = marker.exec(raw)?.[0] ?? "";
  if (item.privateKey) {
    if (endKey.test(text)) item.privateKey = false;
    return item.privateKey ? "" : suffix;
  }
  const hit = inspect(text);
  const continued = item.continued;
  const field = fields.exec(text);
  const value = field ? text.slice(field.index + field[0].length).trim() : undefined;
  if (text.trim()) item.continued = false;
  if (beginKey.test(text) && !endKey.test(text)) item.privateKey = true;
  if (/(?:Bearer|Basic)\s*$/i.test(text) || value === "") item.continued = true;
  // If a protected structured value is still open, its following lines are
  // not independent records. Keep the rest of this item private.
  if (
    privateTag.test(text) ||
    (value &&
      ((value.startsWith("{") && !value.includes("}")) ||
        (value.startsWith("[") && !value.includes("]")) ||
        ((value.startsWith('"') || value.startsWith("'")) && !value.slice(1).includes(value[0]!))))
  )
    item.blocked = true;
  if (!hit && !continued && !item.continued) return raw;
  // Only preserve text whose raw offsets are unambiguous. Quoted fields may
  // be parts of objects with other confidential keys, so reject that record.
  const prefix =
    hit && !continued && raw === text && hit.category !== "field" ? raw.slice(0, hit.index) : "";
  return `${prefix}[redacted:${hit?.category ?? "field"}]${suffix}`;
}

// One instance per run. Only plain Han prose may pass before a record boundary.
// Never roll an unresolved token out of the window: discard that item on overflow.
export class OutputStream {
  private readonly items = new Map<string, Item>();
  private size = 0;
  constructor(private readonly emit: (itemId: string, safe: string) => void) {}

  push({ itemId, channel, text }: Pick<Delta, "itemId" | "channel" | "text">) {
    if (channel !== "message") return;
    this.size += text.length;
    if (this.size > MAX_OUTPUT) throw Error("reply limit");
    let item = this.items.get(itemId);
    if (!item) {
      if (this.items.size >= MAX_ITEMS) throw Error("reply limit");
      assertPublicId(itemId);
      item = { tail: "", privateKey: false, continued: false, blocked: false };
      this.items.set(itemId, item);
    }
    if (item.blocked) return;
    let safe = "";
    let start = 0;
    for (;;) {
      const newline = text.indexOf("\n", start);
      const part = text.slice(start, newline < 0 ? undefined : newline);
      if (item.tail.length + part.length > MAX_TAIL) {
        item.tail = "";
        item.blocked = true;
        safe += "[redacted:limit]";
        break;
      }
      item.tail += part;
      if (newline < 0) {
        if (
          !item.privateKey &&
          !item.continued &&
          item.tail.length === part.length &&
          /^[\u4e00-\u9fff。，！？、]+$/u.test(part) &&
          !/[密口令私验身证银手住家护]/u.test(part)
        ) {
          safe += part;
          item.tail = "";
        }
        break;
      }
      safe += `${record(item, item.tail)}\n`;
      item.tail = "";
      if (item.blocked) break;
      start = newline + 1;
    }
    if (safe) this.emit(itemId, safe);
  }

  finish() {
    for (const [id, item] of this.items) {
      if (!item.tail || item.blocked) continue;
      const safe = record(item, item.tail);
      if (safe) this.emit(id, safe);
    }
    this.items.clear();
  }
}

export function redactOutput(text: string): string {
  const output: string[] = [];
  const filter = new OutputStream((_item, safe) => output.push(safe));
  filter.push({ channel: "message", itemId: "final", text });
  filter.finish();
  return output.join("");
}

function assertPublicId(id: string) {
  if (inspect(detectionText(id))) throw Error("invalid output identifier");
}

export function publicProgress(value: Progress): Progress {
  assertPublicId(value.subagentId);
  switch (value.kind) {
    case "subagent_spawn":
      if (value.parentSubagentId) assertPublicId(value.parentSubagentId);
      if (value.model) assertPublicId(value.model);
      return { ...value, name: redactOutput(value.name), task: redactOutput(value.task) };
    case "subagent_step":
      assertPublicId(value.stepId);
      return {
        ...value,
        category: redactOutput(value.category),
        detail:
          /command|terminal|reasoning|thought|think|shell|tool|stdout|stderr|执行|命令|思考|工具/i.test(
            detectionText(value.category),
          )
            ? value.status
            : redactOutput(value.detail),
      };
    case "subagent_state":
      return {
        ...value,
        summary: value.summary && redactOutput(value.summary),
        error: value.error && "[redacted:error]",
      };
  }
}
