import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const workflowsDir = path.resolve(import.meta.dirname, "../../../.github/workflows");
const workflowText = readFileSync(path.join(workflowsDir, "publish-server-image.yml"), "utf8");
const publisherDir = path.resolve(workflowsDir, "../actions/publish-image");
const publisherText = readFileSync(path.join(publisherDir, "action.yml"), "utf8");
const scannerText = readFileSync(
  path.resolve(workflowsDir, "../actions/setup-trivy/action.yml"),
  "utf8",
);
interface WorkflowStep {
  id?: string;
  if?: string;
  uses?: string;
  "continue-on-error"?: boolean;
  run?: string;
  with?: Record<string, unknown>;
}
interface WorkflowJob {
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  uses?: string;
  "runs-on"?: string;
  permissions?: Record<string, string>;
  strategy?: { matrix?: { arch?: string[]; include?: Array<Record<string, string>> } };
  steps: WorkflowStep[];
  concurrency?: { group: string; queue?: string; "cancel-in-progress": boolean };
}

const workflow = parse(workflowText) as {
  concurrency: { group: string; "cancel-in-progress": string };
  on: Record<string, { branches?: string[]; tags?: string[] } | null>;
  jobs: {
    validate: WorkflowJob;
    build: WorkflowJob;
    publish: WorkflowJob;
  };
};
const ci = parse(readFileSync(path.join(workflowsDir, "ci.yml"), "utf8")) as {
  concurrency: { group: string; "cancel-in-progress": string };
  jobs: Record<string, WorkflowJob>;
};
const suites = parse(readFileSync(path.join(workflowsDir, "test-suites.yml"), "utf8")) as {
  jobs: Record<string, WorkflowJob>;
};
const publisher = parse(publisherText) as { runs: { steps: WorkflowStep[] } };
const publicationAction = "./.github/actions/publish-image";

describe("server image publish workflow", () => {
  it("builds every architecture natively instead of emulating arm64", () => {
    expect(workflowText).not.toContain("setup-qemu-action");
    const build = workflow.jobs.build;
    expect(build["runs-on"]).toContain("matrix.runner");
    expect(build.strategy?.matrix?.arch).toEqual(["amd64", "arm64"]);
    const runners = Object.fromEntries(
      (build.strategy?.matrix?.include ?? [])
        .filter((entry) => entry.arch !== undefined)
        .map((entry) => [entry.arch, entry.runner]),
    );
    expect(runners).toEqual({ amd64: "ubuntu-latest", arm64: "ubuntu-24.04-arm" });
  });

  it("combines native architecture builds and attests published images", () => {
    const publish = workflow.jobs.publish;
    expect(publish.needs).toEqual(["build"]);
    expect(publish.if).toContain("needs.build.result == 'success'");
    expect(publish.steps.some((step) => step.uses === publicationAction)).toBe(true);
    expect(publish.permissions?.attestations).toBe("write");
    expect(workflowText).toContain("push-by-digest=true");
    const manifest = publisher.runs.steps.findIndex((step) =>
      step.run?.includes('"$ACTION_PATH/publish.sh"'),
    );
    const attest = publisher.runs.steps.findIndex((step) =>
      step.uses?.startsWith("actions/attest-build-provenance@"),
    );
    expect(manifest).toBeGreaterThanOrEqual(0);
    expect(attest).toBeGreaterThan(manifest);
  });

  it("checks credentials before making native digests available", () => {
    const nativeSteps = workflow.jobs.build.steps;
    const nativeScan = nativeSteps.findIndex((step) =>
      step.run?.includes("check-image.sh /tmp/rootfs.tar"),
    );
    const upload = nativeSteps.findIndex((step) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    );
    expect(nativeScan).toBeGreaterThanOrEqual(0);
    const nativeBuild = nativeSteps.find((step) => step.id === "build");
    expect(nativeBuild?.with?.outputs).toContain("type=tar,dest=/tmp/rootfs.tar");
    expect(upload).toBeGreaterThan(nativeScan);
  });

  it("publishes main from ci.yml alongside test suites", () => {
    expect(workflow.on.push?.branches).toBeUndefined();
    expect(workflow.on).toHaveProperty("workflow_call");
    const publish = ci.jobs["publish-server-image"];
    expect(publish?.uses).toBe("./.github/workflows/publish-server-image.yml");
    expect(publish?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(ci.jobs.tests?.uses).toBe("./.github/workflows/test-suites.yml");
  });

  it("lets main revisions validate independently and retains pending release work", () => {
    for (const concurrency of [ci.concurrency, workflow.concurrency]) {
      expect(concurrency.group).toContain("github.run_id");
      expect(concurrency.group).toContain("github.event.pull_request.number");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions expression
      expect(concurrency["cancel-in-progress"]).toBe("${{ github.event_name == 'pull_request' }}");
    }
    expect(workflow.jobs.publish?.concurrency?.queue).toBe("max");
    expect(workflow.jobs.publish?.concurrency?.["cancel-in-progress"]).toBe(false);
  });

  it("lets only the newest waiting main revision replace a queued one, never a running one", () => {
    const locks = [
      suites.jobs["static-checks"],
      suites.jobs["unit-tests-shard"],
      suites.jobs["unit-tests-processes"],
      suites.jobs["test-integration-shard"],
      ci.jobs["publish-server-image"],
    ].map((job) => job?.concurrency);
    expect(new Set(locks.map((lock) => lock?.group)).size).toBe(locks.length);
    for (const lock of locks) {
      expect(lock?.group).toMatch(/main/);
      expect(lock?.queue).toBeUndefined();
      expect(lock?.["cancel-in-progress"]).toBeUndefined();
    }
    for (const name of ["tests", "publish-server-image"]) {
      expect(ci.jobs[name]?.needs, name).toBeUndefined();
    }
    for (const name of [
      "static-checks",
      "unit-tests-shard",
      "unit-tests-processes",
      "test-integration-shard",
    ]) {
      expect(suites.jobs[name]?.needs, name).toBeUndefined();
    }
  });

  it("keeps pull requests read-only and external actions pinned to a commit", () => {
    const validate = workflow.jobs.validate;
    expect(validate.if).toBe("github.event_name == 'pull_request'");
    expect(validate.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.publish.if).toContain("github.event_name != 'pull_request'");
    const build = validate.steps.find((step) => step.uses?.startsWith("docker/build-push-action@"));
    expect(build?.with?.push).toBe(false);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions cache scope
    const cacheScope = "scope=pr-${{ github.event.pull_request.number }}-${{ matrix.name }}";
    expect(build?.with?.["cache-from"]).toContain(cacheScope);
    expect(build?.with?.["cache-to"]).toContain(cacheScope);
    for (const text of [workflowText, publisherText, scannerText]) {
      for (const match of text.matchAll(/uses:\s+([^\s#]+)/g)) {
        if (match[1] === publicationAction || match[1] === "./.github/actions/setup-trivy")
          continue;
        expect(match[1], match[1]).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });
});
