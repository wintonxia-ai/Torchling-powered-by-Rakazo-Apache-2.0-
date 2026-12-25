import { LOCAL_BROWSER_ERROR_CODES } from "./types.ts";

/**
 * Immutable hard-denied domain suffixes (financial, payment, brokerage, crypto,
 * password managers, and core identity providers).
 * Cannot be disabled or overridden by remote configuration or prompts.
 */
export const HARD_DENIED_DOMAINS: readonly string[] = Object.freeze([
  // Major Chinese banks & financial institutions
  "icbc.com.cn",
  "ccb.com",
  "abchina.com",
  "boc.cn",
  "cmbchina.com",
  "bankcomm.com",
  "psbc.com",
  "pingan.com",
  "cib.com.cn",
  "spdb.com.cn",
  "cebbank.com",
  "cmbc.com.cn",
  "citicbank.com",
  "hxb.com.cn",
  "cgbchina.com.cn",
  // Payment & clearing platforms
  "alipay.com",
  "tenpay.com",
  "pay.weixin.qq.com",
  "unionpay.com",
  "95516.com",
  "paypal.com",
  "stripe.com",
  "adyen.com",
  "wise.com",
  // International banks
  "chase.com",
  "bankofamerica.com",
  "wellsfargo.com",
  "citibank.com",
  "citi.com",
  "hsbc.com",
  "barclays.co.uk",
  "jpmorgan.com",
  // Brokerages & crypto exchanges
  "eastmoney.com",
  "futunn.com",
  "futuhk.com",
  "tigerbrokers.com",
  "ibkr.com",
  "interactivebrokers.com",
  "schwab.com",
  "fidelity.com",
  "robinhood.com",
  "binance.com",
  "coinbase.com",
  "okx.com",
  "kraken.com",
  "bybit.com",
  // Password managers & core identity providers
  "1password.com",
  "bitwarden.com",
  "lastpass.com",
  "dashlane.com",
  "nordpass.com",
  "accounts.google.com",
  "login.microsoftonline.com",
  "login.live.com",
  "appleid.apple.com",
  "idmsa.apple.com",
  "account.apple.com",
]);

const ALLOWED_LOCAL_HTTP_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

export type DenylistCheckResult =
  | {
      allowed: true;
      origin: string;
      hostname: string;
      protocol: string;
    }
  | {
      allowed: false;
      code: typeof LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST;
      reason: string;
      matchedRule?: string;
    };

function normalizeHostname(rawHostname: string): string {
  // Lowercase, remove trailing DNS root dots, and strip IPv6 brackets if any.
  let host = rawHostname.trim().toLowerCase();
  while (host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  return host;
}

function matchesDomainRule(normalizedHost: string, deniedDomain: string): boolean {
  return normalizedHost === deniedDomain || normalizedHost.endsWith(`.${deniedDomain}`);
}

/**
 * Checks a raw URL or origin against the immutable hard denylist.
 * Guards against protocol bypasses, mixed case, subdomains, trailing DNS dots,
 * URL percent-encoding tricks, and embedded control characters.
 */
export function checkHardDenylist(rawUrl: string): DenylistCheckResult {
  if (typeof rawUrl !== "string") {
    return {
      allowed: false,
      code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
      reason: "Invalid URL value",
    };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      allowed: false,
      code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
      reason: "Empty URL is not allowed",
    };
  }

  // Reject ASCII control characters / newlines that can smuggle schemes or headers.
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return {
        allowed: false,
        code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
        reason: "Control characters in URL are forbidden",
      };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      allowed: false,
      code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
      reason: "Malformed URL is forbidden",
    };
  }

  const protocol = parsed.protocol.toLowerCase();
  const normalizedHost = normalizeHostname(parsed.hostname);

  if (!normalizedHost) {
    return {
      allowed: false,
      code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
      reason: `Protocol ${protocol} without valid host is forbidden`,
      matchedRule: protocol,
    };
  }

  if (protocol === "http:") {
    if (!ALLOWED_LOCAL_HTTP_HOSTS.has(normalizedHost)) {
      return {
        allowed: false,
        code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
        reason: `Plaintext HTTP is only allowed for localhost/127.0.0.1, rejected ${normalizedHost}`,
        matchedRule: "http:",
      };
    }
  } else if (protocol !== "https:") {
    return {
      allowed: false,
      code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
      reason: `Protocol ${protocol} is in the hard denylist`,
      matchedRule: protocol,
    };
  }

  // Reject URLs containing credentials (user:pass@host) to avoid authority confusion.
  if (parsed.username || parsed.password) {
    return {
      allowed: false,
      code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
      reason: "Embedded credentials in URL authority are forbidden",
      matchedRule: "authority-userinfo",
    };
  }

  for (const denied of HARD_DENIED_DOMAINS) {
    if (matchesDomainRule(normalizedHost, denied)) {
      return {
        allowed: false,
        code: LOCAL_BROWSER_ERROR_CODES.HARD_DENYLIST,
        reason: `Domain ${normalizedHost} matches hard-denied rule ${denied}`,
        matchedRule: denied,
      };
    }
  }

  const portPart = parsed.port ? `:${parsed.port}` : "";
  const canonicalOrigin = `${protocol}//${normalizedHost}${portPart}`;

  return {
    allowed: true,
    origin: canonicalOrigin,
    hostname: normalizedHost,
    protocol,
  };
}

export function toCanonicalOrigin(rawUrl: string): string | null {
  const result = checkHardDenylist(rawUrl);
  return result.allowed ? result.origin : null;
}

export function isServerBaseUrlAllowed(rawUrl: string): boolean {
  const result = checkHardDenylist(rawUrl);
  return result.allowed;
}
