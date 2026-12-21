import assert from "node:assert/strict";
import { join } from "node:path";

export async function checkFiles({ p, state, record, run, admin, destination }) {
  const chat = p.getByLabel("私聊消息", { exact: true });
  const nav = p.getByRole("navigation", { name: "岗位工作区" });
  const action = (name) => nav.getByRole("button", { name, exact: true });
  const draft = "模拟未发送草稿";
  for (const status of [403, 404, 401, 503]) {
    await run("文件独立授权" + status, async () => {
      if (status === 403) await chat.fill(draft);
      const from = record.requests.length;
      state.fileStatus = status;
      try {
        await action("共享文件").click();
        const files = p.locator('[aria-label="岗位共享文件"]');
        await files.getByText(/无法读取岗位共享文件/).waitFor();
        assert.equal(await files.getByText("排期.pdf").count(), 0);
        const publish = files.getByRole("button", { name: "发布文件" });
        assert.equal(await publish.count(), admin ? 1 : 0);
        if (admin) assert(await publish.isEnabled());
        await p.waitForLoadState("networkidle");
        const issued = record.requests.slice(from);
        const lists = issued.filter((r) => r.path.endsWith("/private-chat/files"));
        assert(lists.every((r) => !r.failure || r.failure === "net::ERR_ABORTED"));
        assert.deepEqual(lists.filter((r) => !r.failure).map((r) => r.status), [status]);
        assert.deepEqual(issued.filter((r) => r.path.endsWith("/private-chat")).map((r) => r.status),
          status === 401 ? [200] : []);
        await p.screenshot({ path: join(destination, record.role + "-文件提示" + status + ".png") });
      } finally {
        state.fileStatus = 0;
        await action("对话").click();
      }
      await p.getByText("模拟旧内容", { exact: true }).first().waitFor();
      assert.equal(await chat.inputValue(), draft);
    }, status === 401);
  }
}
