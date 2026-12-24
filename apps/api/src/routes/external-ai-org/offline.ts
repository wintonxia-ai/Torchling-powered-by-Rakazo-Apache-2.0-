import type { OfflineNotice } from "@rakazo/contracts/external-ai-org";
import { noticeDetail, publicNotice } from "@rakazo/contracts/external-ai-org";

export function offlineResponse(notice?: OfflineNotice) {
  const parsed = noticeDetail.safeParse(notice);
  const offlineNotice = parsed.success ? parsed.data : publicNotice(undefined, "maintenance");
  const code = "SERVICE_OFFLINE";
  return Response.json(
    { code, error: { code, message: offlineNotice.displayMessage, offlineNotice } },
    {
      status: 503,
      headers: {
        "Retry-After": String(offlineNotice.retryAfterSeconds ?? 60),
        "Cache-Control": "no-store",
      },
    },
  );
}
