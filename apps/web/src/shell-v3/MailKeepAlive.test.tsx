// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { expect, it, vi } from "vitest";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import type { MailBridge } from "../pages/torchling/torchlink/mail-bridge";
import { MailKeepAlive } from "./MailKeepAlive";

const state = vi.hoisted(() => ({
  space: "s",
  user: "u",
  route: "messages",
  epoch: 1,
  org: "org",
  denied: false,
  mounts: 0,
  disposed: 0,
  bridge: undefined as MailBridge | undefined,
}));
vi.mock("./workspace-context", () => ({
  useWorkspace: () => ({
    data: { uid: state.user, spaces: [] },
    activeSpaceId: state.space,
    route: state.route,
    denied: state.denied,
  }),
}));
vi.mock("./navigation-cache", () => ({
  useNavigationAccess: () => ({
    uid: state.user,
    org: state.org,
    sessionEpoch: state.epoch,
    permissionEpoch: 0,
  }),
}));
vi.mock("../pages/torchling/torchlink/slots", () => ({
  MailSlot: ({ bridge }: { bridge: MailBridge }) => {
    state.bridge = bridge;
    useLayoutEffect(() => {
      state.mounts++;
      return () => {
        state.disposed++;
      };
    }, []);
    return <div data-visibility={String(bridge.visible)}>{state.user}</div>;
  },
}));
it("prewarms once, keeps the same instance hidden, and destroys it on changed scope, invalidation or revoked access", async () => {
  const host = document.createElement("div");
  const root = createQueryRoot(host);
  const render = () =>
    act(async () =>
      root.render(
        <MailKeepAlive>
          <span>shell</span>
        </MailKeepAlive>,
      ),
    );
  try {
    await render();
    expect(state.mounts).toBe(1);
    expect(state.bridge?.visible).toBe(false);
    const ready = {
      v: 1 as const,
      type: "mail.ready" as const,
      requestId: "start",
      nonce: "n",
      issuedAt: new Date().toISOString(),
      mailboxId: "box",
    };
    await act(async () => {
      await state.bridge?.action(ready);
    });
    expect(state.mounts).toBe(1);
    state.route = "mail";
    await render();
    expect(state.bridge?.visible).toBe(true);
    state.route = "calendar";
    await render();
    expect(state.bridge?.visible).toBe(false);
    expect(state.mounts).toBe(1);
    state.space = "s2";
    await render();
    state.org = "o2";
    await render();
    state.user = "v";
    await render();
    state.epoch++;
    await render();
    expect(state.disposed).toBe(4);
    expect(host.querySelector("[data-visibility]")?.textContent).toBe("v");
    await act(async () => {
      await state.bridge?.action({
        v: 1,
        type: "mail.sessionInvalid",
        requestId: "x",
        nonce: "n",
        issuedAt: new Date().toISOString(),
      });
    });
    expect(state.disposed).toBe(5);
    expect(host.querySelector("[data-visibility]")).toBeNull();
    state.epoch++;
    await render();
    await act(async () => {
      await state.bridge?.action(ready);
    });
    await act(async () => {
      await state.bridge?.action({ ...ready, mailboxId: "other" });
    });
    expect(state.disposed).toBe(6);
    expect(host.querySelector("[data-visibility]")).toBeNull();
    state.epoch++;
    await render();
    state.denied = true;
    await render();
    expect(state.disposed).toBe(7);
  } finally {
    await act(async () => root.unmount());
  }
});
