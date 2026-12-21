import { writeSync } from "node:fs";

// Avoid logging error objects, messages, stacks or rejected values. The native
// uncaught exception printer can also include arguments and environment secrets.
function fatal(origin: "uncaughtException" | "unhandledRejection") {
  try {
    writeSync(2, "Fatal process error (" + origin + ")\n");
  } finally {
    process.exit(Number(process.exitCode) || 1);
  }
}

/** Keep listeners installed for libraries that re-raise a signal during cleanup. */
export function stopOnShutdownSignals(stop: () => unknown): void {
  // The worker installs its own drain and transient database outage handlers
  // after signal registration. Leave those in control when present.
  process.on("uncaughtException", (_error, origin) => {
    if (process.listenerCount("uncaughtException") === 1) fatal(origin);
  });
  process.on("unhandledRejection", () => {
    if (process.listenerCount("unhandledRejection") === 1) fatal("unhandledRejection");
  });
  let stopping: Promise<unknown> | undefined;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = Promise.resolve()
        .then(stop)
        .catch(() => {
          process.exitCode = Number(process.exitCode) || 1;
          console.error("Service shutdown failed");
        });
    });
  }
}
