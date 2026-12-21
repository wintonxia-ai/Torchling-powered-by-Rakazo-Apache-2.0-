import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const id = process.argv[2];
const request = JSON.parse(readFileSync(0, "utf8"));
const [platform, identity, six, task, skills, memory, history, latest] = request.layers;
switch (id) {
  case "required-1":
    assert.equal(request.layers.length, 8);
    assert.equal(six.length, 6);
    assert.equal(six[0], "复核员");
    break;
  case "regression-1":
    assert.equal(history[0].currentTurn, true);
    assert.equal(latest.length, 0);
    assert.equal(history[1].toolCallId, history[2].toolCallId);
    break;
  case "regression-2":
    assert.equal(task.constraints[0].passWhen, "一致");
    assert.equal(memory.length, 0);
    break;
  case "regression-3":
    assert.deepEqual([platform, identity], ["platform", "identity"]);
    assert.equal(skills[0].trust, "approvedSkill");
    break;
  case "regression-4":
    assert.equal(request.tools[0].description, "读取样本");
    assert.equal(request.tools[0].inputSchema.additionalProperties, false);
    break;
  default:
    throw Error("Unknown regression");
}
console.log(`${id} PASS`);
