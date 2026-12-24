import { expect, it } from "vitest";
import { orgProposalTools } from "./builtin-fleet.tool-definition.js";
import { organizationCreator } from "./meta-creation.prompt.js";
import { hasUntrustedMailRef, l0Violation } from "./meta-creation-guard.js";

it("recognizes external mail and derived references before dispatch", () => {
  expect(hasUntrustedMailRef({ summary: { derivedFrom: [{ type: "UntrustedMailRef" }] } })).toBe(
    true,
  );
  expect(hasUntrustedMailRef({ context: { mailRef: { id: "m" } } })).toBe(true);
  expect(hasUntrustedMailRef({ tainted: true })).toBe(true);
  expect(
    hasUntrustedMailRef({
      derivedFrom: { refId: "m", source: "external_mail", contentDigest: "0".repeat(64) },
    }),
  ).toBe(true);
  for (const ref of [
    '{"source":"external_mail","tainted":true}',
    "[[external_mail:abc]]",
    "external_mail_summary",
    "外部邮件 · 摘要",
    { trust: { externalMail: true } },
  ])
    expect(hasUntrustedMailRef({ history: [ref] })).toBe(true);
  expect(hasUntrustedMailRef({ name: "example", externalMail: false })).toBe(false);
});
it("exposes only proposal tools in the organization guide", () => {
  expect(l0Violation(organizationCreator.body)).toBeUndefined();
  for (const tool of Object.values(orgProposalTools))
    expect(organizationCreator.body).toContain(tool.name);
});
