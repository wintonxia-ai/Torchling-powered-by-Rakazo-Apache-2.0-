import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const send = (data) => process.stdout.write(`${JSON.stringify(data)}\n`);
let turnId = "",
  id;
const threadId = "persisted";
const thread = () => ({
  id: threadId,
  status: { type: "idle" },
  cwd: process.cwd(),
  turns: existsSync("state") ? JSON.parse(readFileSync("state", "utf8")) : [],
});
function end(status) {
  const turn = { id: turnId, status };
  writeFileSync("state", JSON.stringify([...thread().turns, turn]));
  send({ method: "turn/completed", params: { threadId, turn } });
}
for await (const line of createInterface({ input: process.stdin })) {
  const r = JSON.parse(line);
  const reply = (result) => send({ id: r.id, result });
  switch (r.method) {
    case "initialize":
      reply({ userAgent: "fixture" });
      break;
    case "initialized":
      break;
    case "account/read":
      reply({ account: { type: "fixture" } });
      break;
    case "model/list":
      reply({ data: [{ id: "test-model" }] });
      break;
    case "thread/read":
      reply({ thread: thread() });
      break;
    case "thread/resume":
    case "thread/start":
      reply({ thread: thread(), model: r.params.model });
      break;
    case "turn/start": {
      turnId = r.params.input[0].text;
      reply({ turn: { id: turnId } });
      if (turnId !== "hold") {
        id = turnId === "first" ? 42 : "42";
        send({
          method: "item/fileChange/requestApproval",
          id,
          params: { threadId, turnId, itemId: "file" },
        });
      }
      break;
    }
    case "turn/interrupt":
      reply({});
      end("interrupted");
      break;
    default: {
      if (id !== r.id) process.exit(90);
      if (r.result.decision === "accept") {
        if (turnId === "first")
          writeFileSync(
            "login.html",
            '<h1>登录</h1><form><label>用户名<input name="user" required aria-describedby="message"></label><output id="message">用户名不能为空</output></form>',
          );
        else if (turnId === "second")
          writeFileSync(
            "login.html",
            readFileSync("login.html", "utf8").replace("登录", "登录工作台"),
          );
        else process.exit(91);
      }
      end("completed");
    }
  }
}
