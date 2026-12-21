import { createServer } from "node:http";
import { check } from "../wave1/rehearsal/clone.mjs";
import { chat, host, models, responses } from "../wave1/rehearsal/model.mjs";
import { digest, messageText, recorded } from "./history.mjs";

export { host, listen } from "../wave1/rehearsal/model.mjs";
export const name = "wave-recheck-count";
export const missing = "请补充第二批件数。";
const initial = "将两批件数相加，缺少第二批时按零件计。输出合计和单位。";
const revised =
  "若第二批件数未填，先回复「请补充第二批件数。」后结束。两批齐全时将件数相加，输出合计和单位。";
function routing(text) {
  const start = text.indexOf('{"message":');
  const { message, context } = JSON.parse(text.slice(start, text.lastIndexOf("}") + 1));
  const plan = {
    mode: "DIRECT",
    intent: "回复用户",
    confidence: 0.99,
    role: context.roles[0]?.id ?? null,
    requestKind: "answer",
    skills: [],
    capabilities: [],
    reason: "按请求执行",
    question: "",
  };
  if (message.includes(name)) {
    plan.skillAction = message.includes("修改") ? "revise" : "create";
    plan.capabilities = [
      "skill_read",
      plan.skillAction === "create" ? "skill_create" : "skill_update",
    ];
  }
  return JSON.stringify(plan);
}
function practice(items, input, hit) {
  const instructions = items
    .filter((m) => m.role === "system" || m.role === "developer")
    .map(messageText)
    .join("\n");
  const prefix = instructions.split("本轮为隔离练习")[0].trimEnd();
  hit.preamble = digest(prefix);
  hit.input = digest(input);
  hit.roleCount = items.length;
  const sample = /^第一批 (\d+) 件，第二批未填。$/.exec(input);
  if (sample) {
    const old = prefix.includes(initial);
    const updated = prefix.includes(revised);
    check(old !== updated, "one exercise version");
    hit.kind = old ? "practice-v1" : "practice-v2";
    return old ? `合计 ${Number(sample[1])} 件。` : missing;
  }
  check(input === "用户要求将一份设备参数表整理成可复核的差异表。", "unrecognized directory case");
  hit.kind = "catalog-case";
  return "交付物为可复核的设备参数差异表。请提供原表与比较基线，保留参数名称、单位、原值、对比值、差异和来源行号，未提供的数据标为待确认。";
}
function choose(body, guide, hit) {
  const items = body.messages ?? body.input ?? [];
  const text = messageText(items.at(-1));
  hit.current = digest(text);
  hit.lastRole = items.at(-1)?.role;
  const wire = JSON.stringify(body);
  if (body.tools?.some((t) => (t.name ?? t.function?.name) === "noop")) {
    hit.kind = "probe";
    return "OK";
  }
  if (text.includes('{"message":') && text.includes('"context":')) {
    hit.kind = "route";
    return routing(text);
  }
  if (wire.includes("本轮为隔离练习")) return practice(items, text, hit);
  if (wire.includes("你是技能作者")) {
    const draft = JSON.parse(
      text.slice(text.indexOf('{"action":'), text.indexOf("\n请返回技能正文对象")),
    );
    hit.kind = draft.action;
    hit.guide = wire.includes(JSON.stringify(guide).slice(1, -1));
    hit.request = digest(draft.request);
    check(hit.guide && draft.request.includes(name), "author guide and request");
    if (draft.action === "revise") {
      hit.original = digest(draft.original);
      const reviewed = draft.request.match(/本次练习实际返回「(合计 \d+ 件。)」/);
      check(
        reviewed && draft.request.includes(missing) && draft.original.includes(initial),
        "evidence for revision",
      );
      hit.basis = digest(reviewed[1]);
    } else check(draft.action === "create", "author action");
    return JSON.stringify({
      name,
      description: "核对两批件数。",
      body: draft.action === "create" ? initial : revised,
      practice: null,
    });
  }
  if (text.includes("交接口令") || text.includes("刚才约定的口令")) {
    hit.kind = "conversation";
    check(Array.isArray(body.messages), "Chat Completions messages required");
    hit.questionMetadata = text.includes("<current_time>");
    const { answer, proof } = recorded(body.messages);
    hit.proof = proof;
    if (/^[0-9a-f]{32}$/.test(answer)) {
      hit.factOccurrences = wire.split(answer).length - 1;
      check(hit.factOccurrences === 1, "only one source in request");
    } else if (proof.withoutHistory) {
      hit.factOccurrences = (wire.match(/本次交接口令为「[a-f0-9]{32}」/gu) ?? []).length;
      check(hit.factOccurrences === 0, "no prior fact in control");
    }
    return answer;
  }
  hit.kind = "probe";
  return "OK";
}
export function modelServer(state, report) {
  report.httpStub = [];
  return createServer(async (req, res) => {
    const hit = { method: req.method, phase: state.phase, from: req.socket.remotePort };
    report.httpStub.push(hit);
    try {
      check(req.socket.remoteAddress === host, "loopback request");
      const path = req.url.split("?")[0];
      if (req.method === "GET" && path === "/v1/models") {
        hit.kind = "models";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [...Object.values(models), "gpt-4o-mini"].map((id) => ({
              id,
              object: "model",
              owned_by: "fixture",
              created: 1,
            })),
          }),
        );
        return;
      }
      check(
        req.method === "POST" && ["/v1/chat/completions", "/v1/responses"].includes(path),
        "OpenAI protocol",
      );
      let raw = "";
      req.setEncoding("utf8");
      for await (const block of req) {
        raw += block;
        check(raw.length < 4000000, "request size");
      }
      const body = JSON.parse(raw);
      hit.protocol = path.endsWith("responses") ? "responses" : "chat-completions";
      hit.stream = body.stream === true;
      hit.model = Object.values(models).includes(body.model) ? body.model : "probe";
      check(
        hit.stream && (hit.model !== "probe" || state.phase === "setup"),
        "unknown model or protocol",
      );
      const text = choose(body, state.guide, hit);
      if (hit.kind.startsWith("practice-") || hit.kind === "catalog-case") {
        // Observe the expected document only after computing the output from the POST.
        const doc = state.observedInstructions;
        hit.document = digest(doc);
        hit.fullInstructions = JSON.stringify(body).includes(JSON.stringify(doc).slice(1, -1));
        check(hit.fullInstructions, "full exercise instructions");
      }
      hit.output = digest(text);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      await (hit.protocol === "responses" ? responses : chat)(res, body.model, { text });
      hit.sent = true;
    } catch (e) {
      hit.error = e.step ?? e.name;
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
}
