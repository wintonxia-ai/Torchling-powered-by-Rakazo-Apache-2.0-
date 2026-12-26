import type { LiveMeetingVisualCard } from "@rakazo/contracts/live-meetings";
import {
  LIVE_MEETING_SPOKEN_MAX_HAN,
  LIVE_MEETING_SPOKEN_MIN_HAN,
  LiveMeetingVisualCardSchema,
  SpokenSummarySchema,
} from "@rakazo/contracts/live-meetings";
import { redactOutput } from "@rakazo/contracts/node/stream-dlp";
import { z } from "zod";

const hidden = "[redacted:field]";
const mask = /\[redacted:/i;
const notice =
  "这部分内容涉及敏感信息，已做保密处理，暂时不在会议中朗读。请大家查看会议卡片中的公开内容。如有需要进一步核实的事项，请通过已授权的渠道单独确认，避免在会上分享个人信息。谢谢大家。";
const oralSecrets =
  /(?:密码|口令|密钥|令牌|私钥|验证码|动态码|校验码|短信码|手机号|password|token|api[ _-]?key|otp|pin码)\s*(?:是|为|叫|[:=]|[a-z\d一二三四五六七八九零])/iu;
function compact(value: string) {
  return value
    .normalize("NFKC")
    .replace(/[\p{C}\p{P}\p{Z}\p{S}]/gu, "")
    .toLowerCase();
}

// Guard the whole field. With structured output even a safe-looking suffix can
// be the remainder of a secret begun on the preceding line.
export function safeText(raw: string, privatePrompt?: string) {
  const filtered = redactOutput(raw);
  const privateText = compact(privatePrompt ?? "");
  const normalized = raw.normalize("NFKC").replace(/\p{Cf}/gu, "");
  // Formatting must not split a field name, a code or a phone number just
  // before the speech normalizer removes those same markers.
  const plain = normalized.replace(/[*~`|]/g, "");
  if (
    filtered !== raw ||
    mask.test(raw) ||
    (plain !== normalized && redactOutput(plain) !== plain) ||
    oralSecrets.test(plain) ||
    (privatePrompt && /owner_private_prompt/i.test(raw)) ||
    (Array.from(privateText).length >= 6 && compact(raw).includes(privateText))
  )
    return hidden;
  return filtered;
}

const digits = "零一二三四五六七八九";
function integer(s: string) {
  if (s.length > 4 || s.startsWith("0")) return Array.from(s, (c) => digits[Number(c)]).join("");
  let out = "";
  for (const [index, n] of Array.from(s, Number).entries()) {
    const power = s.length - index - 1;
    if (n === 0) {
      if (power && !out.endsWith("零")) out += "零";
      continue;
    }
    if (!(index === 0 && power === 1 && n === 1)) out += digits[n];
    out += ["", "十", "百", "千"][power];
  }
  return out.replace(/零$/u, "");
}
const terms: Record<string, string> = {
  KPI: "关键绩效指标",
  OKR: "目标与关键成果",
  ROI: "投资回报率",
  GMV: "成交总额",
  AI: "人工智能",
  API: "应用程序接口",
  B2B: "企业对企业",
  B2C: "企业对消费者",
  SLA: "服务水平协议",
  GDP: "国内生产总值",
  YOY: "同比",
  MOM: "环比",
};
const endings = [
  "以上是本轮讨论的要点，请大家结合会议卡片核对具体信息。",
  "如果有需要补充或更正的地方，欢迎各位提出。",
  "也请大家留意还有哪些问题需要进一步确认，谢谢大家。",
];
function han(text: string) {
  return text.match(/\p{Script=Han}/gu)?.length ?? 0;
}
function spoken(raw: string, privatePrompt?: string) {
  const safe = safeText(raw, privatePrompt);
  if (mask.test(safe)) return SpokenSummarySchema.parse(notice);
  let text = safe
    .replace(/https?:\/\/[^\s，。；！？、）】<>\])|]*/giu, "")
    .normalize("NFKC")
    .replace(/https?:\/\/[^\s\p{Script=Han})\]|]*/giu, "")
    .replace(/Q([1-4])(?!\d)/gi, (_, q: string) => "第" + digits[Number(q)] + "季度")
    .replace(/B2[BC]|[A-Za-z]+/gi, (term) => terms[term.toUpperCase()] ?? term)
    .replace(
      /(-?)(\d+)(?:\.(\d+))?\s*(%?)/g,
      (_, negative: string, whole: string, fraction: string | undefined, percent: string) =>
        (negative ? "负" : "") +
        (percent ? "百分之" : "") +
        integer(whole) +
        (fraction ? "点" + Array.from(fraction, (c) => digits[Number(c)]).join("") : ""),
    )
    .replace(/[,;:|\n]+/g, "，")
    .replace(/[.!?]+/g, "。")
    .replace(/[^\p{Script=Han}，。？！、；：“”\u2018\u2019（）…—]/gu, "")
    .replace(/[，。]{2,}/gu, "。")
    .replace(/^[，。]+/u, "");
  const countHan = han(text);
  if (countHan < 16 || (countHan < 20 && Array.from(text).length < 20)) return null;
  if (!/[。！？]$/u.test(text)) text = text.replace(/，$/u, "") + "。";
  for (const ending of endings) {
    if (han(text) >= LIVE_MEETING_SPOKEN_MIN_HAN) break;
    text += ending;
  }
  if (han(text) > LIVE_MEETING_SPOKEN_MAX_HAN || text.length > 240) {
    let count = 0,
      prefix = "",
      sentence = "";
    for (const c of text) {
      if (
        (/\p{Script=Han}/u.test(c) && ++count > LIVE_MEETING_SPOKEN_MAX_HAN) ||
        prefix.length + c.length > 239
      )
        break;
      prefix += c;
      if (count >= LIVE_MEETING_SPOKEN_MIN_HAN && /[，。！？]/u.test(c)) sentence = prefix;
    }
    text = (sentence || prefix).replace(/[，。！？]+$/u, "") + "。";
  }
  if (mask.test(safeText(text, privatePrompt))) return SpokenSummarySchema.parse(notice);
  return SpokenSummarySchema.safeParse(text).data ?? null;
}

export type GuardedOutput = { spoken_summary: string | null; visual_card: LiveMeetingVisualCard };
const outputSchema = z.strictObject({
  spoken_summary: z.string().max(65536).nullable().optional(),
  visual_card: LiveMeetingVisualCardSchema,
});
export function guardOutput(
  raw: unknown,
  readFiles: ReadonlySet<string>,
  privatePrompt?: string,
): GuardedOutput {
  const result = outputSchema.safeParse(raw);
  if (!result.success) throw Error("会议答复格式无效");
  const { spoken_summary, visual_card: card } = result.data;
  const clean = (s: string) => safeText(s, privatePrompt);
  const references = card.references
    .filter((r) => readFiles.has(r.fileId) && clean(r.fileId) === r.fileId)
    .map((r) => ({ fileId: r.fileId, label: clean(r.label) }));
  const title = clean(card.title);
  const body = clean(card.body);
  // Detect a prompt or a credential spread across otherwise innocuous fields.
  const combined = [title, body, ...references.map((r) => r.label)]
    .filter((value) => value !== hidden)
    .join("");
  const split = clean(combined) !== combined;
  const visual_card = LiveMeetingVisualCardSchema.parse(
    split ? { title: hidden, body: hidden, references: [] } : { title, body, references },
  );
  return {
    visual_card,
    spoken_summary: spoken_summary ? spoken(spoken_summary, privatePrompt) : null,
  };
}
