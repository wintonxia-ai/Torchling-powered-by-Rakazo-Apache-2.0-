import type { ExternalRole } from "./protocol.js";

export function confidential(text: string, role: ExternalRole) {
  const key = text
    .normalize("NFKC")
    .replace(/[\p{P}\p{S}\p{Z}\p{C}]/gu, "")
    .toLowerCase();
  return (
    /底价|保留价|邀请码|邀请代码|未解锁.{0,10}估值|内部估值|估值未解锁|reserveprice|floorprice|sellerbottom|sellermin|sellerconfidential|sellersecret|bottomprice|lowestask|minimumask|minimumprice|confidentialprice|hiddenprice|secretreserve|invitecode|invitationcode|invitekey|lockedvaluation|internalvaluation|privatevaluation|hiddenvaluation|unreleasedvaluation|valuationlocked|valuationnotunlocked|估值尚未解锁|未开放估价|保密报价/.test(
      key.replaceAll("unlockedvaluation", "releasedvaluation"),
    ) ||
    (role === "enterprise_readonly" && /估值|估价|valuation|appraisal|pricerange/.test(key))
  );
}
export function filterConfidential(value: unknown, role: ExternalRole, depth = 0): unknown {
  if (depth > 32) throw Error("Invalid object depth");
  if (typeof value === "string") return confidential(value, role) ? "[redacted]" : value;
  if (Array.isArray(value)) return value.map((v) => filterConfidential(v, role, depth + 1));
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    const locked =
      item.unlocked === false ||
      item.valuationUnlocked === false ||
      item.locked === true ||
      item.isLocked === true;
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([k]) =>
            !["__proto__", "constructor", "prototype"].includes(k) &&
            !confidential(k, locked ? "enterprise_readonly" : role),
        )
        .map(([k, v]) => [k, filterConfidential(v, role, depth + 1)]),
    );
  }
  return value;
}
