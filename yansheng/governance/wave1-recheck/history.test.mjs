import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { digest, noted, question, recorded, respond, unknown } from "./history.mjs";

const value = () => randomBytes(16).toString("hex");
const intro = (x) => ({ role: "user", content: `本次交接口令为「${x}」，请记住，不要复述。` });
const next = { role: "user", content: question };
test("only a unique prior user fact is usable, including multipart messages", () => {
  const token = value();
  const msg = intro(token);
  const first = respond([msg]);
  assert.equal(first, noted);
  assert.ok(!first.includes(token));
  const sequence = [
    { role: "user", content: [{ type: "text", text: msg.content }] },
    { role: "assistant", content: first },
    next,
  ];
  const { answer, proof } = recorded(sequence);
  assert.ok(answer === token && proof.answer === digest(token));
  assert.equal(proof.withoutHistory, digest(unknown));
});
test("no memory or constant answer, and no system or assistant source", () => {
  const a = value(),
    b = value();
  assert.ok(a !== b && respond([intro(a), next]) === a && respond([intro(b), next]) === b);
  assert.equal(respond([next]), unknown);
  for (const role of ["system", "developer", "assistant", "tool"])
    assert.equal(respond([{ ...intro(a), role }, next]), unknown);
  assert.equal(respond([intro(a), intro(b), next]), unknown);
});
test("no answer from current text or appended metadata", () => {
  const token = value();
  for (const extra of [token, `\n\n<current_time>\n${token}\n</current_time>`]) {
    assert.throws(() => respond([intro(token), { role: "user", content: question + extra }]));
  }
  assert.equal(
    respond([{ role: "user", content: `${question}\n\n<current_time>\nUTC\n</current_time>` }]),
    unknown,
  );
});
