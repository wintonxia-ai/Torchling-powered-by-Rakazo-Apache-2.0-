import { randomInt, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { check } from "./clone.mjs";

export const host = "127.0.0.1";
export const skill = "wave-count";
export const answers = {
  single:
    "本次核对范围是两批货物的件数。第一批共 7 件，第二批共 9 件。两个批次统计的单位都是件，可以直接相加。先取第一批的 7 件，再把第二批的 9 件计入，总件数等于 7 加 9。复核时从总数 16 件中减去第一批的 7 件，剩余 9 件，与第二批件数一致。两批合计 16 件。",
  worker: "岗位核对结果为 28 件。",
  summary: "已收到岗位回传，汇总数量为 28 件。",
  dm: "私聊核对结果为 13 件。",
  practice: "合计 9 件。",
  workflow: "复核完成，合计 24 件。",
};
const main = "wave-main",
  backup = "wave-backup",
  router = "wave-router";
export const models = { main, backup, router };
const id = () => randomUUID().replaceAll("-", "");
export async function listen(server) {
  // Choose outside the reserved services' range before asking the OS to bind.
  for (let i = 0; i < 20; i++) {
    const port = randomInt(44000, 48999);
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          resolve();
        });
      });
      return port;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
  throw Error("No loopback port");
}
function packet(res, body, event) {
  if (event) res.write("event: " + event + "\n");
  res.write("data: " + JSON.stringify(body) + "\n\n");
}
export async function chat(res, model, { text, tool }) {
  const chatId = "chatcmpl-" + id(),
    created = Math.floor(Date.now() / 1000);
  const send = (delta, finish_reason = null) =>
    packet(res, {
      id: chatId,
      created,
      model,
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta, finish_reason }],
    });
  send({ role: "assistant", content: "" });
  if (tool) {
    send({
      tool_calls: [
        {
          index: 0,
          id: "call_" + id(),
          type: "function",
          function: { name: tool.name, arguments: "" },
        },
      ],
    });
    send({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(tool.args) } }] });
  } else {
    const n = text === answers.single ? text.length - 11 : Math.ceil(text.length / 2);
    send({ content: text.slice(0, n) });
    await sleep(text === answers.single ? 1600 : 70);
    send({ content: text.slice(n) });
  }
  send({}, tool ? "tool_calls" : "stop");
  packet(res, {
    id: chatId,
    created,
    model,
    object: "chat.completion.chunk",
    choices: [],
    usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
  });
  res.end("data: [DONE]\n\n");
}
export async function responses(res, model, { text, tool }) {
  const response = {
    id: "resp_" + id(),
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "in_progress",
    model,
    output: [],
    error: null,
    incomplete_details: null,
  };
  let seq = 0;
  const send = (type, body) => packet(res, { type, sequence_number: seq++, ...body }, type);
  send("response.created", { response });
  send("response.in_progress", { response });
  const item = tool
    ? {
        type: "function_call",
        id: "fc_" + id(),
        call_id: "call_" + id(),
        name: tool.name,
        arguments: "",
        status: "in_progress",
      }
    : { type: "message", id: "msg_" + id(), role: "assistant", status: "in_progress", content: [] };
  const pos = { output_index: 0, item_id: item.id };
  send("response.output_item.added", { output_index: 0, item });
  if (tool) {
    item.arguments = JSON.stringify(tool.args);
    send("response.function_call_arguments.delta", { ...pos, delta: item.arguments });
    send("response.function_call_arguments.done", {
      ...pos,
      arguments: item.arguments,
      name: item.name,
    });
  } else {
    const part = { type: "output_text", text: "", annotations: [], logprobs: [] };
    const idx = { ...pos, content_index: 0 };
    send("response.content_part.added", { ...idx, part });
    const n = Math.ceil(text.length / 2);
    send("response.output_text.delta", { ...idx, delta: text.slice(0, n), logprobs: [] });
    await sleep(70);
    send("response.output_text.delta", { ...idx, delta: text.slice(n), logprobs: [] });
    part.text = text;
    item.content.push(part);
    send("response.output_text.done", { ...idx, text, logprobs: [] });
    send("response.content_part.done", { ...idx, part });
  }
  item.status = "completed";
  send("response.output_item.done", { output_index: 0, item });
  send("response.completed", {
    response: {
      ...response,
      status: "completed",
      output: [item],
      usage: {
        input_tokens: 40,
        output_tokens: 10,
        total_tokens: 50,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 },
      },
    },
  });
  res.end();
}

function planFor(message, context, state) {
  const proposal = {
    mode: "DIRECT",
    intent: "数量核对",
    confidence: 0.99,
    role: context.roles[0]?.id ?? null,
    requestKind: "answer",
    skills: [],
    capabilities: [],
    reason: "按请求执行",
    question: "",
  };
  if (message.includes("委派核算") && !context.assignedExecutor) {
    check(
      context.coordinator && context.peers.some((p) => p.id === state.executor),
      "executor visible",
    );
    return {
      ...proposal,
      mode: "HANDOFF",
      requestKind: "delegate",
      contactId: state.executor,
      contactText: "核对 16 件与 12 件之和并回传。",
    };
  }
  if (message.includes(skill)) {
    proposal.skillAction = message.includes("修改") ? "revise" : "create";
    proposal.capabilities = [
      "skill_read",
      proposal.skillAction === "create" ? "skill_create" : "skill_update",
    ];
  }
  return proposal;
}
function choose(body, state, entry) {
  const wire = JSON.stringify(body);
  if (state.privateMarkers) {
    entry.confirmationAbsent = state.privateMarkers.every((marker) => !wire.includes(marker));
    check(entry.confirmationAbsent, "business confirmation in model input");
  }
  const tools = body.tools?.map((t) => t.name ?? t.function?.name) ?? [];
  const items = body.messages ?? body.input ?? [];
  const last = items.at(-1);
  const content =
    typeof last?.content === "string"
      ? last.content
      : (last?.content?.map((p) => p.text ?? "").join("") ?? "");
  const say = (kind, text) => {
    entry.kind = kind;
    return { text };
  };
  if (state.phase === "tool-test" && tools.includes("count_items")) {
    entry.kind = "tool";
    return { tool: { name: "count_items", args: { counts: [7, 9] } } };
  }
  if (tools.includes("noop")) return say("probe", "OK");
  if (content.includes('"context":') && content.includes('"message":')) {
    const start = content.indexOf('{"message":');
    const { message, context } = JSON.parse(content.slice(start, content.lastIndexOf("}") + 1));
    entry.roleCount = context.roles.length;
    if (state.removed && context.coordinator) {
      entry.removedAbsent = !context.peers.some((p) => p.id === state.removed);
      check(entry.removedAbsent, "removed peer was offered");
    }
    entry.coordinator = context.coordinator;
    entry.assigned = !!context.assignedExecutor;
    const proposal = planFor(message, context, state);
    entry.mode = proposal.mode;
    entry.skillAction = proposal.skillAction;
    return say("route", JSON.stringify(proposal));
  }
  if (wire.includes("本轮只汇总刚送达的委派结果")) {
    entry.received = wire.includes(answers.worker);
    check(entry.received, "delegation result in summary context");
    return say("summary", answers.summary);
  }
  if (wire.includes("本轮为隔离练习")) return say("practice", answers.practice);
  if (wire.includes("你是技能作者")) {
    entry.fullGuide = wire.includes(JSON.stringify(state.guide).slice(1, -1));
    check(entry.fullGuide, "guide at model boundary");
    const revise = content.includes('"revise"');
    return say(
      revise ? "revise" : "create",
      JSON.stringify({
        name: skill,
        description: "在核对两批货物件数时汇总数量。",
        body:
          "确认输入为两批件数。将件数相加，输出合计和件数单位。" +
          (revise ? "缺少任一件数时先询问。" : ""),
        practice: null,
      }),
    );
  }
  if (
    state.phase === "worker" ||
    state.phase === "new-member" ||
    state.phase === "remaining-member"
  )
    return say("worker", answers.worker);
  if (state.phase === "workflow") return say("workflow", answers.workflow);
  if (state.phase === "dm" || state.phase === "backup") return say("dm", answers.dm);
  if (state.phase === "single") return say("single", answers.single);
  return say("probe", "OK");
}
export function modelServer(state, report) {
  const calls = [];
  report.httpStub = calls;
  return createServer(async (req, res) => {
    const entry = { phase: state.phase, method: req.method, from: req.socket.remotePort };
    calls.push(entry);
    try {
      const path = req.url.split("?")[0];
      check(req.socket.remoteAddress === host, "stub loopback");
      if (path === "/v1/models" && req.method === "GET") {
        entry.kind = "models";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            object: "list",
            data: [...Object.values(models), "gpt-4o-mini"].map((id) => ({
              id,
              object: "model",
              created: 1,
              owned_by: "fixture",
            })),
          }),
        );
        return;
      }
      check(
        req.method === "POST" && ["/v1/chat/completions", "/v1/responses"].includes(path),
        "stub path",
      );
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        check(raw.length < 4000000, "fixture size");
      }
      const body = JSON.parse(raw);
      entry.protocol = path.endsWith("responses") ? "responses" : "chat-completions";
      entry.stream = body.stream === true;
      entry.model = Object.values(models).includes(body.model) ? body.model : "catalog";
      check(entry.model !== "catalog" || state.phase === "setup", "unexpected model");
      const answer = choose(body, state, entry);
      check(entry.stream, "stream required");
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      await (entry.protocol === "responses" ? responses : chat)(res, body.model, answer);
      entry.sent = true;
    } catch (error) {
      entry.error = error.step ?? error.name;
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
}
