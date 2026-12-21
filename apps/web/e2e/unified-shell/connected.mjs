import assert from "node:assert/strict";

export function connectedFixture(url) {
  const { pathname, searchParams } = url;
  if (pathname.endsWith("/accounts")) {
    return {
      uid: "ta",
      spaceId: "home",
      accounts: [{ id: "acct", displayName: "工作账号", providerLabel: "模拟", state: "connected" }],
      content: { available: true },
      section: searchParams.get("section"),
    };
  }
  const now = new Date();
  if (pathname.endsWith("/calendar")) {
    const start = now.setHours(9, 0, 0, 0);
    return {
      calendars: [{ id: "mine", name: "个人安排" }, { id: "team", name: "团队安排" }],
      items: ["方案复核", "团队同步"].map((title, i) => ({
        id: String(i),
        title,
        calendarId: i ? "team" : "mine",
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 3600000).toISOString(),
      })),
    };
  }
  if (pathname.endsWith("/mail")) {
    return {
      items: ["会议纪要", "季度方案"].map((subject, i) => ({
        id: String(i),
        subject,
        from: "项目组",
        preview: "模拟邮件摘要",
        receivedAt: now.toISOString(),
        unread: i === 0,
      })),
    };
  }
  throw new Error("Unexpected connected request " + pathname);
}

export async function checkConnected(p, label, reads) {
  const calendar = label === "日程";
  const actions = calendar
    ? ["预定会议", "新建日程"]
    : ["新建邮件", "彻底删除", "拒收", "回复", "回复全部", "转发", "转发到聊天"];
  const search = p.getByLabel("搜索" + label, { exact: true });
  assert.equal(await search.count(), 1);
  assert.equal(await p.getByRole("heading", { name: label, exact: true }).count(), 1);
  for (const name of actions) {
    const action = p.getByRole("button", { name, exact: true });
    assert.equal(await action.count(), 1, name);
    assert.equal(await action.isDisabled(), true);
  }
  if (calendar) {
    const meeting = p.getByText("团队同步", { exact: true });
    const mine = p.getByText("方案复核", { exact: true });
    const team = p.getByRole("checkbox", { name: "团队安排" });
    await meeting.first().waitFor();
    assert.equal(await p.locator('[aria-label="迷你月历"]').count(), 1);
    assert.equal(await p.locator('[aria-label="月视图"] button').count(), 42);
    assert(await p.getByRole("checkbox", { name: "个人安排" }).isChecked());
    assert(await team.isChecked());
    await team.click();
    await meeting.first().waitFor({ state: "hidden" });
    for (const view of ["周", "日"]) {
      await p.getByRole("tab", { name: view, exact: true }).click();
      await p.locator('[aria-label="' + view + '视图"] section').first().waitFor();
      await mine.first().waitFor();
      assert.equal(await meeting.count(), 0);
    }
    await team.click();
    await meeting.first().waitFor();
    await search.fill("方案");
    await meeting.first().waitFor({ state: "hidden" });
    await mine.first().waitFor();
    await search.fill("");
    await meeting.first().waitFor();
  } else {
    assert.equal(await p.locator('[aria-label="邮件工具"] button').count(), 7);
    await p.getByText("会议纪要", { exact: true }).waitFor();
    await search.fill("季度");
    await p.getByText("会议纪要", { exact: true }).waitFor({ state: "hidden" });
    await p.getByText("季度方案", { exact: true }).waitFor();
    await search.fill("");
    await p.getByText("会议纪要", { exact: true }).waitFor();
  }
  const attempts = reads().filter((r) => r.path.includes("/connected/"));
  const connected = attempts.filter((r) => r.failure !== "net::ERR_ABORTED");
  for (const aborted of attempts.filter((r) => r.failure)) {
    assert.equal(aborted.failure, "net::ERR_ABORTED");
    assert(connected.some((r) => r.path === aborted.path && r.range === aborted.range));
  }
  if (calendar) assert.equal(new Set(connected.filter((r) => r.range).map((r) => r.range)).size, 3);
  assert.deepEqual(connected.map((r) => r.path.split("/").pop()),
    calendar ? ["accounts", "calendar", "calendar", "calendar"] : ["accounts", "mail"]);
  assert(connected.every((r) => r.method === "GET" && r.status === 200));
}
