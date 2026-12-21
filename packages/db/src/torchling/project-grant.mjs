// This is the project grant scope check, not an execution permit. The caller must
// also enforce risk approval, revocation at commit and durable audit.
export function checkProjectGrant({ actor, request, grant, policyVersion, now }) {
  const present = (value) => typeof value === "string" && value.trim().length > 0;
  if (!Number.isSafeInteger(now) || !present(policyVersion)) return "POLICY_UNAVAILABLE";
  if (
    !actor ||
    actor.status !== "active" ||
    actor.organization !== "yansheng" ||
    !["private_ai", "temporary_ai", "public_ai"].includes(actor.type)
  )
    return "IDENTITY_INACTIVE";
  const identityKeys = ["principal", "owner", "platform", "account", "bot"];
  if (!identityKeys.every((key) => present(actor[key]))) return "IDENTITY_INCOMPLETE";
  if (
    !request ||
    !["grantId", "project", "task", "resource", "tool", "action"].every((key) =>
      present(request[key]),
    )
  )
    return "REQUEST_INCOMPLETE";
  if (!grant || grant.id !== request.grantId || grant.status !== "active") return "GRANT_INACTIVE";
  if (grant.policyVersion !== policyVersion) return "POLICY_VERSION_MISMATCH";
  if (
    grant.organization !== actor.organization ||
    !identityKeys.every((key) => grant[key] === actor[key])
  )
    return "IDENTITY_MISMATCH";
  if (request.project !== grant.project || request.task !== grant.task) return "TASK_OUT_OF_SCOPE";
  if (
    !Number.isSafeInteger(grant.validFrom) ||
    !Number.isSafeInteger(grant.expiresAt) ||
    now < grant.validFrom ||
    now >= grant.expiresAt
  )
    return "OUTSIDE_VALIDITY";
  // Match whole per-operation tuples; never combine a resource from one rule
  // with a tool or action from a different rule or grant.
  const keys = ["resource", "tool", "action"];
  const valid = (rules) =>
    Array.isArray(rules) &&
    rules.every((rule) => rule && keys.every((key) => present(rule[key]) && rule[key] !== "*"));
  if (!valid(grant.prohibitions) || !valid(grant.operations)) return "INVALID_SCOPE";
  const matches = (rule) => keys.every((key) => rule[key] === request[key]);
  if (grant.prohibitions.some(matches)) return "PROHIBITED";
  return grant.operations.some(matches) ? "SCOPE_MATCH" : "ACTION_OUT_OF_SCOPE";
}
