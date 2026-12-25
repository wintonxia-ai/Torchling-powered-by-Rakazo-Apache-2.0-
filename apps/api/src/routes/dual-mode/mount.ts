import { Hono } from "hono";
import type {
  DualModeBindingUpdateNotification,
  DualModeInboundEventsDeps,
  DualModePublicKeyResolver,
  DualModeSessionActor,
  DualModeSnapshotDeps,
} from "./events-inbound.js";
import {
  createPublicKeyResolverFromMap,
  createPublicKeyResolverFromVerification,
  createPublicKeyResolverFromVerifyRings,
  mountDualModeBindingSnapshot,
  mountDualModeInboundEvents,
} from "./events-inbound.js";
import type {
  DualModeFilePointerContent,
  DualModeFilePointerDownloadDeps,
} from "./file-pointer-download.js";
import { mountFilePointerDownload } from "./file-pointer-download.js";

export const DUAL_MODE_ROUTE_PREFIX = "/api/v1/dual-mode";

export interface MountDualModeRoutesDeps {
  readonly filePointerDownload?: DualModeFilePointerDownloadDeps;
  readonly inboundEvents?: DualModeInboundEventsDeps;
  readonly snapshot?: DualModeSnapshotDeps;
}

/**
 * Builds the standalone Dual-Mode Hono router containing:
 * - `GET /file-pointers/:token` (cookie-less signed file stream)
 * - `POST /events/inbound` (Ed25519 signed Direction B inbound events)
 * - `GET /bindings/:bindingId/snapshot` (authenticated same-user/same-space monotonic rev snapshot)
 */
export function dualModeRoutes(deps: MountDualModeRoutesDeps): Hono {
  const api = new Hono();
  if (deps.filePointerDownload) {
    mountFilePointerDownload(api, deps.filePointerDownload);
  }
  if (deps.inboundEvents) {
    mountDualModeInboundEvents(api, deps.inboundEvents);
  }
  if (deps.snapshot) {
    mountDualModeBindingSnapshot(api, deps.snapshot);
  }
  return api;
}

/**
 * Single-line mounting entrypoint for P0-Final composition root wiring.
 * Mounts all configured Dual-Mode endpoints under `/api/v1/dual-mode`.
 */
export function mountDualModeRoutes(app: Hono, deps: MountDualModeRoutesDeps): void {
  if (!deps.filePointerDownload && !deps.inboundEvents && !deps.snapshot) {
    return;
  }
  app.route(DUAL_MODE_ROUTE_PREFIX, dualModeRoutes(deps));
}

export type {
  DualModeBindingUpdateNotification,
  DualModeFilePointerContent,
  DualModeFilePointerDownloadDeps,
  DualModeInboundEventsDeps,
  DualModePublicKeyResolver,
  DualModeSessionActor,
  DualModeSnapshotDeps,
};
export {
  createPublicKeyResolverFromMap,
  createPublicKeyResolverFromVerification,
  createPublicKeyResolverFromVerifyRings,
  mountDualModeBindingSnapshot,
  mountDualModeInboundEvents,
  mountFilePointerDownload,
};
