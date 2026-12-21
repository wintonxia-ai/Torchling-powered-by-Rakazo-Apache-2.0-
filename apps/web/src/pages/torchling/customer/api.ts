import { t } from "@lingui/core/macro";
import { deadlineSignal, readBoundedJsonResponse } from "@rakazo/core";
import { z } from "zod";
import type { CustomerChannel, CustomerMessage } from "./types";

const portal = "/api/v1/nexusone/customer/records";
const internal = "/api/v1/torchling/customer";
const id = z.string().min(1);
const record = z.object({
  id: z.uuid(),
  line: z.union([z.literal(1), z.literal(2)]),
  speaker: z.enum(["customer", "assistant", "admin"]),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
const replay = record.extend({
  customerKey: id,
  userKey: id,
  projectId: id,
  purpose: id,
  botId: id,
});
const receipt = z.object({ id: z.uuid(), expiresAt: z.iso.datetime(), replayed: z.boolean() });

export class CustomerRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(
  path: string,
  signal?: AbortSignal,
  spaceId?: string,
  body?: { text: string; requestId: string },
) {
  const external = path === portal || path.startsWith(`${portal}/`);
  const headers = new Headers();
  if (!external && spaceId) headers.set("X-Rakazo-Space-Id", spaceId);
  if (body) headers.set("Content-Type", "application/json");
  const deadline = deadlineSignal(20_000, signal);
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers,
    credentials: external ? "omit" : "same-origin",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: deadline,
  });
  if (response.status !== 200) {
    throw new CustomerRefusal(
      response.status,
      external
        ? t`客户通道暂不可用，请从项目入口重新打开。`
        : response.status === 403 || response.status === 401
          ? t`无权访问客户回放，请核对登录状态与权限。`
          : t`客户回放暂不可用，请重新读取。`,
    );
  }
  return readBoundedJsonResponse<unknown>(response, 4 * 1024 * 1024, deadline);
}

type Row = z.infer<typeof record>;
function active(row: Row, line: 1 | 2) {
  const now = Date.now();
  if (row.line !== line || row.speaker === (line === 1 ? "admin" : "customer"))
    throw new CustomerRefusal(403, t`当前记录不可用。`);
  // Only the server determines when a record becomes readable. Enforce upper bounds locally.
  return now < cutoff(row);
}

async function detail(base: string, row: Row, signal: AbortSignal, spaceId?: string) {
  const result = z
    .object({ record: record.extend({ text: z.string() }) })
    .parse(await request(`${base}/${encodeURIComponent(row.id)}`, signal, spaceId)).record;
  if (
    result.id !== row.id ||
    result.speaker !== row.speaker ||
    result.createdAt !== row.createdAt ||
    result.expiresAt !== row.expiresAt ||
    !active(result, row.line)
  )
    throw new CustomerRefusal(403, t`记录已失效，请重新读取。`);
  return result.text;
}

// The customer gateway owns identity. Neither the page key nor any employee session is forwarded.
export async function getCustomerChannel(
  _uid: string,
  signal: AbortSignal,
): Promise<CustomerChannel> {
  const { records } = z.object({ records: z.array(record) }).parse(await request(portal, signal));
  const rows = records
    .filter((r) => active(r, 1))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const messages: CustomerMessage[] = [];
  for (const row of rows) {
    const body = await detail(portal, row, signal);
    messages.push({
      id: row.id,
      role: row.speaker === "customer" ? "customer" : "assistant",
      body,
      at: row.createdAt,
    });
  }
  return {
    sessions: [{ id: "current", name: t`项目助手会话` }],
    activeSessionId: "current",
    messages,
    project: { name: t`当前授权项目`, owner: "", scope: t`本次授权范围` },
    platformName: "NexusOne",
    expiresAt: earliest(rows),
  };
}

export async function sendCustomerMessage(text: string, requestId: string) {
  const result = receipt.parse(await request(portal, undefined, undefined, { requestId, text }));
  if (Date.parse(result.expiresAt) <= Date.now())
    throw new CustomerRefusal(403, t`客户授权已到期。`);
  return result;
}

function cutoff(row: Row) {
  const midnight = new Date(row.createdAt);
  midnight.setUTCHours(midnight.getUTCHours() < 16 ? 16 : 40, 0, 0, 0);
  return Math.min(Date.parse(row.expiresAt), midnight.getTime());
}

function earliest(rows: Row[]) {
  return rows.reduce<number | null>((end, row) => Math.min(end ?? Infinity, cutoff(row)), null);
}

export type ReplayRow = z.infer<typeof replay>;
export type ReplaySource = "replays" | "lines/1" | "lines/2";

export async function getReplayDetail(
  source: ReplaySource,
  row: ReplayRow,
  spaceId: string | undefined,
  signal: AbortSignal,
) {
  const response = await request(
    `${internal}/${source}/${encodeURIComponent(row.id)}`,
    signal,
    spaceId,
  );
  const { record: result } = z
    .object({ record: replay.extend({ text: z.string() }) })
    .parse(response);
  if (
    !active(result, source === "lines/2" ? 2 : 1) ||
    Object.entries(row).some(([key, value]) => result[key as keyof ReplayRow] !== value)
  )
    throw new CustomerRefusal(403, t`记录已失效，请重新读取。`);
  return { text: result.text, expiresAt: cutoff(result) };
}

export async function getReplayList(spaceId: string | undefined, signal: AbortSignal) {
  async function list(source: ReplaySource) {
    let response: unknown;
    try {
      response = await request(`${internal}/${source}`, signal, spaceId);
    } catch (error) {
      if (error instanceof CustomerRefusal && error.status === 403) return null;
      throw error;
    }
    const data = z.object({ records: z.array(replay) }).parse(response);
    return data.records.filter((r) => active(r, source === "lines/2" ? 2 : 1));
  }
  // Empty lists are authorized. A refused replay list never grants a dual-line probe.
  const replays = await list("replays");
  const canReplay = replays !== null;
  const records = replays ?? [];
  const [one, two] = canReplay
    ? await Promise.all([list("lines/1"), list("lines/2")])
    : [null, null];
  const canDualLine = one !== null && two !== null;
  return {
    records,
    dualLine1: canDualLine ? one : [],
    dualLine2: canDualLine ? two : [],
    permissions: { canReplay, canDualLine },
    expiresAt: earliest(canDualLine ? [...records, ...one, ...two] : records),
  };
}
