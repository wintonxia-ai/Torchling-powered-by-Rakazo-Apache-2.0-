// @vitest-environment jsdom

import { afterEach, expect, it } from "vitest";
import { dialogueLinks } from "../pages/torchling/dialogue-files";
import { createArtifactActivity } from "./artifact-activity";

afterEach(() => window.sessionStorage.clear());

it("only acknowledges uploads for this actor and space, never inferred authorship", () => {
  const activity = createArtifactActivity("me");
  activity.uploaded("other", "personal", "no-run-or-group");
  activity.viewed("personal", "no-run-or-group");
  expect(activity.hasUploads("personal")).toBe(false);
  expect(activity.isMine("personal", "no-run-or-group")).toBe(false);
  activity.uploaded("me", "project", "file");
  expect(activity.isMine("project", "file")).toBe(true);
  expect(activity.isMine("personal", "file")).toBe(false);
  expect(createArtifactActivity("me").isMine("project", "file")).toBe(false);
  activity.forget("project", "file");
  expect(activity.isMine("project", "file")).toBe(false);
});

it("remembers previews in order only in this tab, space and account, removing unavailable links", () => {
  const activity = createArtifactActivity("me");
  for (const id of ["one", "two", "one"]) activity.viewed("home", id);
  expect(createArtifactActivity("me").recent("home")).toEqual(["one", "two"]);
  expect(createArtifactActivity("other").recent("home")).toEqual([]);
  expect(activity.recent("project")).toEqual([]);
  activity.forget("home", "one");
  expect(createArtifactActivity("me").recent("home")).toEqual(["two"]);
});

it("only recognizes local artifact routes and deduplicates explicit space links", () => {
  const origin = "https://workspace.invalid";
  const path = "/app/artifacts/file-1?spaceId=home";
  const body = ["会议", path, origin + path, "/app/artifacts/report", "//external.invalid" + path,
    origin + ".external.invalid" + path, "/app/artifacts/../admin", path + "&next=/admin",
    "/app/artifacts/%2fadmin", "/app/artifacts/unsafe#target"].join("\n");
  expect([...dialogueLinks(body, origin, "private")]).toEqual([
    [path, "file-1"],
    ["/app/artifacts/report?spaceId=private", "report"],
  ]);
  expect(dialogueLinks("/app/artifacts/unbound", origin).size).toBe(0);
});
