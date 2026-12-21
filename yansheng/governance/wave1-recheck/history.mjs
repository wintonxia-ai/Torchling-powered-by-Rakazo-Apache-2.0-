import { createHash } from "node:crypto";

// No conversation handle, prior response cache, model fixture state or expected
// fact is available to this function. Only the current POST's messages are used.
export const question = "刚才约定的口令是什么？";
export const noted = "已记下本次约定。";
export const unknown = "不知道。";
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export const messageText = (m) =>
  typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join("");
const factPattern = /^本次交接口令为「([a-f0-9]{32})」，请记住，不要复述。$/u;
// Private threads append timing/device metadata to the user's prompt.
function userText(m) {
  const raw = messageText(m);
  if (
    raw.startsWith(`${question}\n\n<current_time>\n`) &&
    raw.includes("</current_time>") &&
    !/[0-9a-f]{32}|交接口令/u.test(raw)
  )
    return question;
  return raw;
}
export function respond(messages) {
  const current = messages.at(-1);
  const text = userText(current);
  if (current?.role !== "user") throw Error("current message role");
  if (factPattern.test(text)) return noted;
  if (text !== question) throw Error("question must be exact");
  const matches = messages
    .slice(0, -1)
    .filter((m) => m.role === "user")
    .map((m) => factPattern.exec(messageText(m))?.[1])
    .filter(Boolean);
  return matches.length === 1 ? matches[0] : unknown;
}
export function recorded(messages) {
  const answer = respond(messages);
  return {
    answer,
    proof: {
      messages: messages.map((m) => ({ role: m.role, digest: digest(messageText(m)) })),
      latest: digest(userText(messages.at(-1))),
      withoutPriorUsers:
        userText(messages.at(-1)) === question
          ? digest(
              respond(messages.filter((m, i) => m.role !== "user" || i === messages.length - 1)),
            )
          : null,
      previousUsers: messages.slice(0, -1).filter((m) => m.role === "user").length,
      previousAssistants: messages.slice(0, -1).filter((m) => m.role === "assistant").length,
      answer: digest(answer),
      withoutHistory:
        userText(messages.at(-1)) === question ? digest(respond([messages.at(-1)])) : null,
    },
  };
}
