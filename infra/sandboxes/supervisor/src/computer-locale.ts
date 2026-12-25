import { z } from "zod";

/** The owner's time zone and app language a computer request may carry. */
export const computerLocaleFields = {
  timezone: z.string().max(100).optional(),
  language: z.string().max(100).optional(),
};

/** The owner's clock and app language for a computer; each absent keeps the image default. */
export interface ComputerLocale {
  timezone?: string;
  lang?: string;
  language?: string;
}

interface LocaleSpec {
  readonly lang: string;
  readonly language: string;
}

/**
 * Strict static whitelist covering every locale in AppLocaleSchema.
 * Output values are compile-time constants so untrusted input never reaches container Env or shell.
 */
const SUPPORTED_LOCALE_SPECS: Readonly<Record<string, LocaleSpec>> = {
  "zh-cn": { lang: "zh_CN.UTF-8", language: "zh_CN:zh" },
  "zh-tw": { lang: "zh_TW.UTF-8", language: "zh_TW:zh" },
  en: { lang: "en_US.UTF-8", language: "en_US:en" },
  de: { lang: "C.UTF-8", language: "de" },
  ko: { lang: "C.UTF-8", language: "ko" },
  tr: { lang: "C.UTF-8", language: "tr" },
  hi: { lang: "C.UTF-8", language: "hi" },
  "pt-br": { lang: "C.UTF-8", language: "pt_BR:pt" },
  es: { lang: "C.UTF-8", language: "es" },
  ru: { lang: "C.UTF-8", language: "ru" },
  fr: { lang: "C.UTF-8", language: "fr" },
  he: { lang: "C.UTF-8", language: "he" },
  nl: { lang: "C.UTF-8", language: "nl" },
  ja: { lang: "C.UTF-8", language: "ja" },
  pl: { lang: "C.UTF-8", language: "pl" },
  th: { lang: "C.UTF-8", language: "th" },
  vi: { lang: "C.UTF-8", language: "vi" },
};

const LOCALE_ALIASES: Readonly<Record<string, string>> = {
  zh: "zh-cn",
  "zh-hans": "zh-cn",
  "zh-hans-cn": "zh-cn",
  "zh-hant": "zh-tw",
  "zh-hant-tw": "zh-tw",
  "en-us": "en",
  // Accept already-resolved POSIX LANGUAGE strings so computerLocaleEnv is idempotent.
  "zh_cn:zh": "zh-cn",
  "zh_tw:zh": "zh-tw",
  "en_us:en": "en",
  "pt_br:pt": "pt-br",
};

const IMAGE_DEFAULT_LANG = "C.UTF-8";

function resolveTimezone(raw: string | null | undefined): string | undefined {
  const timezone = raw?.trim();
  if (!timezone || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/.test(timezone)) {
    return undefined;
  }
  try {
    // Intl accepts any case, but zone files are case-sensitive, so use Intl's spelling. It may
    // be a legacy link (Asia/Calcutta for Asia/Kolkata); the image's tzdata ships those too.
    return new Intl.DateTimeFormat("en", {
      timeZone: timezone,
    }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

function resolveLocaleSpec(raw: string | null | undefined): LocaleSpec | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const directAlias = LOCALE_ALIASES[trimmed.toLowerCase()];
  if (directAlias) return SUPPORTED_LOCALE_SPECS[directAlias];

  const normalized = trimmed.replaceAll("_", "-");
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(normalized)) return undefined;
  try {
    const canonical = Intl.getCanonicalLocales(normalized)[0]?.toLowerCase();
    if (!canonical) return undefined;
    const key = LOCALE_ALIASES[canonical] ?? canonical;
    return SUPPORTED_LOCALE_SPECS[key];
  } catch {
    return undefined;
  }
}

/**
 * The account's time zone and language as a computer can use them, or nothing for a value
 * that is not an IANA zone or a whitelisted app language tag. A bad value keeps the default
 * instead of stopping the computer from starting.
 */
export function resolveComputerLocale(input: {
  timezone?: string | null;
  language?: string | null;
}): ComputerLocale {
  const locale: ComputerLocale = {};
  const timezone = resolveTimezone(input.timezone);
  if (timezone) locale.timezone = timezone;
  const spec = resolveLocaleSpec(input.language);
  if (spec) {
    locale.lang = spec.lang;
    locale.language = spec.language;
  }
  return locale;
}

/** TZ for the clock; LANG and LANGUAGE for glibc, GTK, terminals, and the browser. */
export function computerLocaleEnv(locale: ComputerLocale | undefined): string[] {
  const timezone = resolveTimezone(locale?.timezone);
  const spec = resolveLocaleSpec(locale?.language);
  return [
    ...(timezone ? [`TZ=${timezone}`] : []),
    ...(spec ? [`LANG=${spec.lang}`, `LANGUAGE=${spec.language}`] : []),
  ];
}

function readSingleEnvValue(
  env: string[] | null | undefined,
  key: "TZ" | "LANG" | "LANGUAGE",
): { ok: true; value: string | undefined } | { ok: false } {
  const prefix = `${key}=`;
  const matches = (env ?? []).filter((entry) => entry.startsWith(prefix));
  if (matches.length > 1) return { ok: false };
  return { ok: true, value: matches[0]?.slice(prefix.length) };
}

/** Whether a computer runs with this locale; the environment is fixed when it is created. */
export function computerLocaleMatches(
  env: string[] | null | undefined,
  desired: ComputerLocale | undefined,
): boolean {
  const want = computerLocaleEnv(desired);
  const haveTz = readSingleEnvValue(env, "TZ");
  const haveLang = readSingleEnvValue(env, "LANG");
  const haveLanguage = readSingleEnvValue(env, "LANGUAGE");
  if (!haveTz.ok || !haveLang.ok || !haveLanguage.ok) return false;

  const wantTz = want.find((entry) => entry.startsWith("TZ="))?.slice(3);
  const wantLang = want.find((entry) => entry.startsWith("LANG="))?.slice(5);
  const wantLanguage = want.find((entry) => entry.startsWith("LANGUAGE="))?.slice(9);

  if (haveTz.value !== wantTz) return false;
  if (haveLanguage.value !== wantLanguage) return false;
  if (wantLang !== undefined) return haveLang.value === wantLang;
  // Docker merges the image's default `ENV LANG=C.UTF-8` into container Config.Env.
  return haveLang.value === undefined || haveLang.value === IMAGE_DEFAULT_LANG;
}
