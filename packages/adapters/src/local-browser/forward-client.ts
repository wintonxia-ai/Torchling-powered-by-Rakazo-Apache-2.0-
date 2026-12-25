import type {
  LocalBrowserDispatchRequest,
  LocalBrowserDispatchResult,
  LocalBrowserGateway,
  LocalBrowserStatusResponse,
} from "./protocol.js";
import {
  LOCAL_BROWSER_DEFAULT_TIMEOUT_MS,
  LOCAL_BROWSER_ERROR_CODES,
  LOCAL_BROWSER_INTERNAL_DISPATCH_PATH,
  localBrowserForwardSecret,
} from "./protocol.js";

export interface LocalBrowserForwardClientOptions {
  apiUrl: string;
  forwardSecret: string;
  fetchFn?: typeof fetch;
}

/**
 * 0-SQL worker-to-API internal forwarding client.
 * Sends signed internal dispatch requests to the single-replica API process holding the
 * active WSS relay registry. Never exposed publicly (Caddy blocks /internal/* with 404).
 */
export function createLocalBrowserForwardClient(
  options: LocalBrowserForwardClientOptions,
): LocalBrowserGateway {
  const baseUrl = options.apiUrl.replace(/\/+$/, "");
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const authHeader = `Bearer ${options.forwardSecret}`;

  return {
    async getStatus(scope): Promise<LocalBrowserStatusResponse> {
      try {
        const res = await fetchFn(`${baseUrl}${LOCAL_BROWSER_INTERNAL_DISPATCH_PATH}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: authHeader,
          },
          body: JSON.stringify({
            op: "status",
            userId: scope.userId,
            spaceId: scope.spaceId,
          }),
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) {
          return {
            connected: false,
            activeOrigin: null,
            allowedOrigins: [],
            pendingWriteConfirm: false,
          };
        }
        return (await res.json()) as LocalBrowserStatusResponse;
      } catch {
        return {
          connected: false,
          activeOrigin: null,
          allowedOrigins: [],
          pendingWriteConfirm: false,
        };
      }
    },

    async dispatch(
      request: LocalBrowserDispatchRequest,
      signal?: AbortSignal,
    ): Promise<LocalBrowserDispatchResult> {
      const timeoutMs = request.timeoutMs ?? LOCAL_BROWSER_DEFAULT_TIMEOUT_MS;
      const timeoutSignal = AbortSignal.timeout(timeoutMs + 5_000);
      const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      try {
        const res = await fetchFn(`${baseUrl}${LOCAL_BROWSER_INTERNAL_DISPATCH_PATH}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: authHeader,
          },
          body: JSON.stringify({
            op: "dispatch",
            ...request,
          }),
          signal: combined,
        });
        if (!res.ok) {
          let parsed: { error?: { code?: string; message?: string } } | null = null;
          try {
            parsed = (await res.json()) as { error?: { code?: string; message?: string } };
          } catch {
            // ignore
          }
          return {
            ok: false,
            error: {
              code:
                (parsed?.error?.code as LocalBrowserDispatchResult extends {
                  ok: false;
                  error: { code: infer C };
                }
                  ? C
                  : never) ?? LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
              message: parsed?.error?.message ?? `Internal relay dispatch failed (${res.status})`,
            },
          };
        }
        return (await res.json()) as LocalBrowserDispatchResult;
      } catch (err) {
        return {
          ok: false,
          error: {
            code: LOCAL_BROWSER_ERROR_CODES.EXTENSION_OFFLINE,
            message: err instanceof Error ? err.message : "Local browser relay unreachable",
          },
        };
      }
    },
  };
}

export function createLocalBrowserForwardClientFromEnv(
  encryptionKey: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): LocalBrowserGateway | undefined {
  const apiUrl = env.API_URL?.trim();
  if (!apiUrl || !encryptionKey) return undefined;
  return createLocalBrowserForwardClient({
    apiUrl,
    forwardSecret: localBrowserForwardSecret(encryptionKey),
  });
}
