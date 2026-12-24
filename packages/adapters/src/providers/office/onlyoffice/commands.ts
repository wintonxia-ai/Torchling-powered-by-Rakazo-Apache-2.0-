import type { OfficeJwtSecrets } from "./jwt.js";
import { signOfficeJwt } from "./jwt.js";

export type OfficeCommandRuntime = {
  commandUrl: string;
  secrets: OfficeJwtSecrets;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
};

async function postCommand(runtime: OfficeCommandRuntime, body: Record<string, unknown>) {
  const now = runtime.now?.();
  const [headerToken, token] = await Promise.all([
    signOfficeJwt("command", { payload: body }, runtime.secrets, now),
    signOfficeJwt("command", body, runtime.secrets, now),
  ]);
  const fetchImpl = runtime.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), runtime.timeoutMs ?? 8000);
  try {
    const response = await fetchImpl(runtime.commandUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${headerToken}`,
      },
      body: JSON.stringify({ ...body, token }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw new Error("OFFICE_COMMAND");
    const result = (await response.json()) as { error?: number };
    if (result.error !== 0 && result.error !== 4) throw new Error("OFFICE_COMMAND");
  } finally {
    clearTimeout(timer);
  }
}

export async function forceSaveOffice(
  runtime: OfficeCommandRuntime,
  documentKey: string,
  requestId: string,
) {
  await postCommand(runtime, { c: "forcesave", key: documentKey, userdata: requestId });
}

export async function dropOffice(
  runtime: OfficeCommandRuntime,
  documentKey: string,
  participantId?: string,
) {
  const body: Record<string, unknown> = { c: "drop", key: documentKey };
  if (participantId) body.users = [participantId];
  await postCommand(runtime, body);
}
