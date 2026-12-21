import { onError, os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { expect, it, vi } from "vitest";
import { handleRpcError } from "../rpc-errors.js";
import { dispatchPrefix } from "./project-draft-dispatch.js";
import type { ThreadTarget } from "./thread-target.js";
import { sendThreadMessage } from "./thread-target.js";

const target = { kind: "bot", threadId: "thread", botId: "bot" } as ThreadTarget;
const actor = { spaceId: "space", userId: "user" } as Actor;
const input = {
  text: "Prepare a draft",
  clientNonce: `${dispatchPrefix}12345678-1234-1234-1234-123456789abc`,
};

function dispatch(transaction: () => Promise<unknown>, receipt: { id: string } | null) {
  vi.stubEnv("TORCHLING_ISOLATED_DRAFTS", "1");
  const prisma = {
    $transaction: transaction,
    message: { findUnique: vi.fn().mockResolvedValue(receipt) },
  };
  return sendThreadMessage(
    { prisma } as unknown as Parameters<typeof sendThreadMessage>[0],
    actor,
    target,
    input,
  );
}

it("returns the same 409 and business code when another dispatch won the transaction", async () => {
  const failure = new Error("transaction failed");
  const send = os.handler(() => dispatch(vi.fn().mockRejectedValue(failure), { id: "winner" }));
  const intercept = vi.fn(handleRpcError);
  const rpc = new RPCHandler(
    { send },
    {
      clientInterceptors: [onError((error, { path }) => intercept(error, path))],
    },
  );
  const { response } = await rpc.handle(
    new Request("https://api.example.test/rpc/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    { prefix: "/rpc" },
  );
  expect(intercept.mock.calls[0]?.[0]).toBeInstanceOf(ClientError);
  expect(response?.status).toBe(409);
  expect(await response?.json()).toMatchObject({
    json: { status: 409, code: "CONFLICT", message: "Project dispatch already used" },
  });
});

it("preserves the transaction fault if there is no dispatch receipt", async () => {
  const failure = new Error("transaction failed");
  await expect(dispatch(vi.fn().mockRejectedValue(failure), null)).rejects.toBe(failure);
});

it("rejects a duplicate found under the thread lock as a domain conflict", async () => {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    space: { findUnique: vi.fn().mockResolvedValue({ pausedAt: null, deletingAt: null }) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    message: { findUnique: vi.fn().mockResolvedValue({ id: "winner" }) },
  };
  const transaction = vi
    .fn()
    .mockImplementation((work: (client: typeof tx) => Promise<unknown>) => work(tx));
  await expect(dispatch(transaction, null)).rejects.toMatchObject({
    kind: "CONFLICT",
    code: "CONFLICT",
    message: "Project dispatch already used",
  });
  expect(tx.message.findUnique).toHaveBeenCalledOnce();
});
