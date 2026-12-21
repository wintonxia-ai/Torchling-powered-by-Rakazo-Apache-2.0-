import { expect, it } from "vitest";
import { localCliEnvironment } from "./local-orca-adapter.js";

it("keeps the local profile without a worker identity, remote target or API secrets", () => {
  const env = localCliEnvironment(
    {
      USERPROFILE: "local",
      ORCA_AGENT_SESSION_ID: "stale",
      ORCA_TERMINAL_HANDLE: "stale",
      ORCA_ENVIRONMENT: "remote",
      ORCA_DISPATCH_ID: "dead",
      ORCA_TASK_ID: "dead",
      ORCA_SESSION_ID: "dead",
      DATABASE_URL: "private",
    },
    "bin",
  );
  expect(env.USERPROFILE).toBe("local");
  expect(Object.keys(env).filter((k) => k.startsWith("ORCA_"))).toEqual(["ORCA_CLI_COMMAND"]);
  expect(env.DATABASE_URL).toBeUndefined();
});
