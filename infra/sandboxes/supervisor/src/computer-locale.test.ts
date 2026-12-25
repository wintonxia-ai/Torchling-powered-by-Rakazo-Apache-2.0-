import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computerLocaleEnv,
  computerLocaleMatches,
  resolveComputerLocale,
} from "./computer-locale.js";
import { containerCreateOptions } from "./computer-spec.js";

describe("computer time zone and language", () => {
  it("maps whitelisted app languages to static POSIX LANG and LANGUAGE constants", () => {
    expect(resolveComputerLocale({})).toEqual({});
    expect(resolveComputerLocale({ timezone: null, language: null })).toEqual({});
    expect(resolveComputerLocale({ timezone: "Asia/Shanghai", language: "zh-CN" })).toEqual({
      timezone: "Asia/Shanghai",
      lang: "zh_CN.UTF-8",
      language: "zh_CN:zh",
    });
    expect(resolveComputerLocale({ timezone: "Asia/Taipei", language: "zh-TW" })).toEqual({
      timezone: "Asia/Taipei",
      lang: "zh_TW.UTF-8",
      language: "zh_TW:zh",
    });
    expect(resolveComputerLocale({ timezone: "America/New_York", language: "en" })).toEqual({
      timezone: "America/New_York",
      lang: "en_US.UTF-8",
      language: "en_US:en",
    });
    expect(resolveComputerLocale({ timezone: " Europe/Warsaw ", language: "pl" })).toEqual({
      timezone: "Europe/Warsaw",
      lang: "C.UTF-8",
      language: "pl",
    });
    expect(
      resolveComputerLocale({ timezone: "America/Argentina/Buenos_Aires", language: "pt_br" }),
    ).toEqual({
      timezone: "America/Buenos_Aires",
      lang: "C.UTF-8",
      language: "pt_BR:pt",
    });
    // The zone files are case-sensitive, so the computer gets Intl's spelling, also for an alias
    // the account saved in another case.
    expect(resolveComputerLocale({ timezone: "europe/warsaw" })).toEqual({
      timezone: "Europe/Warsaw",
    });
    expect(resolveComputerLocale({ timezone: "europe/kyiv" })).toEqual({
      timezone: "Europe/Kiev",
    });
    expect(resolveComputerLocale({ timezone: "Asia/Kolkata" })).toEqual({
      timezone: "Asia/Calcutta",
    });
    expect(resolveComputerLocale({ timezone: "Etc/GMT+3", language: "zh-Hant-TW" })).toEqual({
      timezone: "Etc/GMT+3",
      lang: "zh_TW.UTF-8",
      language: "zh_TW:zh",
    });
    // Every other AppLocaleSchema entry maps safely to C.UTF-8 + static LANGUAGE constant.
    for (const code of ["de", "ko", "tr", "hi", "es", "ru", "fr", "he", "nl", "ja", "th", "vi"]) {
      expect(resolveComputerLocale({ language: code })).toEqual({
        lang: "C.UTF-8",
        language: code,
      });
    }
    // Anything unknown or malicious is dropped rather than interpolated into Env or failing start.
    for (const timezone of ["Mars/Olympus", "../etc/passwd", "Europe/Warsaw\nX=1", "UTC;id", ""]) {
      expect(resolveComputerLocale({ timezone })).toEqual({});
    }
    for (const language of [
      "zh-CN; rm -rf /",
      "pl;rm",
      "-x",
      "pl\nX=1",
      "en US",
      "toolongsubtag-abcdefghij",
      "xx-ZZ",
      "",
    ]) {
      expect(resolveComputerLocale({ language })).toEqual({});
      expect(computerLocaleEnv({ language })).toEqual([]);
    }
  });

  it("starts computers with TZ, LANG, and LANGUAGE only when known", () => {
    const base = {
      name: "rakazo-bot-x",
      image: "img",
      botId: "x",
      spaceId: "s",
      homePath: "/data/x",
    };
    const plain = containerCreateOptions(base).Env;
    expect(plain.some((entry) => /^(TZ|LANG|LANGUAGE)=/.test(entry))).toBe(false);

    const zhEnv = containerCreateOptions({
      ...base,
      locale: resolveComputerLocale({ timezone: "Asia/Shanghai", language: "zh-CN" }),
    }).Env;
    expect(zhEnv).toEqual(
      expect.arrayContaining(["TZ=Asia/Shanghai", "LANG=zh_CN.UTF-8", "LANGUAGE=zh_CN:zh"]),
    );
    expect(zhEnv).toEqual(expect.arrayContaining(plain));

    const plEnv = containerCreateOptions({
      ...base,
      locale: { timezone: "Europe/Warsaw", language: "pl" },
    }).Env;
    expect(plEnv).toEqual(
      expect.arrayContaining(["TZ=Europe/Warsaw", "LANG=C.UTF-8", "LANGUAGE=pl"]),
    );
  });

  it("matches TZ, LANG, and LANGUAGE and triggers rebuild when legacy containers lack LANG", () => {
    const zh = resolveComputerLocale({ timezone: "Asia/Shanghai", language: "zh-CN" });
    const warsaw = resolveComputerLocale({ timezone: "Europe/Warsaw", language: "pl" });
    const env = (locale?: typeof zh) =>
      containerCreateOptions({
        name: "rakazo-bot-x",
        image: "img",
        botId: "x",
        spaceId: "s",
        homePath: "/data/x",
        ...(locale ? { locale } : {}),
      }).Env;

    expect(computerLocaleMatches(env(), {})).toBe(true);
    expect(computerLocaleMatches([...env(), "LANG=C.UTF-8"], {})).toBe(true);
    expect(computerLocaleMatches(null, undefined)).toBe(true);
    expect(computerLocaleMatches(env(zh), zh)).toBe(true);
    expect(computerLocaleMatches(env(warsaw), warsaw)).toBe(true);

    // A legacy container with only LANGUAGE (missing LANG) must NOT match so supervisor rebuilds it.
    expect(computerLocaleMatches(["TZ=Asia/Shanghai", "LANGUAGE=zh_CN:zh"], zh)).toBe(false);
    expect(computerLocaleMatches(["TZ=Asia/Shanghai", "LANG=C.UTF-8", "LANGUAGE=zh-CN"], zh)).toBe(
      false,
    );
    expect(computerLocaleMatches(["TZ=Europe/Warsaw", "LANGUAGE=pl"], warsaw)).toBe(false);

    // Changing or clearing timezone/language must also trigger replacement.
    expect(computerLocaleMatches(env(), zh)).toBe(false);
    expect(computerLocaleMatches(env(zh), {})).toBe(false);
    expect(computerLocaleMatches(env(warsaw), {})).toBe(false);
    expect(
      computerLocaleMatches(
        env(zh),
        resolveComputerLocale({ timezone: "Asia/Shanghai", language: "en" }),
      ),
    ).toBe(false);
    expect(computerLocaleMatches(env(warsaw), { ...warsaw, timezone: "Europe/London" })).toBe(
      false,
    );
    expect(computerLocaleMatches(env(warsaw), { timezone: "Europe/Warsaw" })).toBe(false);
  });

  it("ships Dockerfile.i18n and rakazo-browser with safe dual --lang/--accept-lang injection", () => {
    const computerRoot = path.resolve(import.meta.dirname, "../../computer");
    const dockerfileI18n = readFileSync(path.join(computerRoot, "Dockerfile.i18n"), "utf8");
    const browserScript = readFileSync(path.join(computerRoot, "rakazo-browser"), "utf8");

    expect(dockerfileI18n).not.toContain("\r");
    expect(dockerfileI18n).toContain(
      "FROM ghcr.io/elie222/rakazo/computer@sha256:924aa77cf4a74fb906b09561feecf191682d83ad10b720182e01824a53e18614",
    );
    expect(dockerfileI18n).toContain("ARG APT_MIRROR=https://mirrors.tuna.tsinghua.edu.cn");
    expect(dockerfileI18n).toContain("chromium-l10n");
    expect(dockerfileI18n).toContain("tzdata");
    expect(dockerfileI18n).toContain("/usr/lib/chromium/locales/zh-CN.pak");
    expect(dockerfileI18n).toContain("/usr/share/zoneinfo/Asia/Shanghai");
    expect(dockerfileI18n).toContain(
      "COPY --chmod=755 rakazo-browser /usr/local/bin/rakazo-browser",
    );
    expect(dockerfileI18n).toContain("COPY --chmod=644 embed.html /usr/share/novnc/embed.html");
    expect(dockerfileI18n).toContain(
      "COPY --chmod=644 clipboard-bridge.js /usr/share/novnc/clipboard-bridge.js",
    );
    expect(dockerfileI18n).toContain(
      "COPY --chmod=644 desktop-ime.js /usr/share/novnc/desktop-ime.js",
    );
    expect(dockerfileI18n).not.toMatch(/^\s*ENV\s+(TZ|LANGUAGE|LANG)=/m);
    expect(dockerfileI18n.trimEnd().endsWith("USER 1000:1000")).toBe(true);

    // rakazo-browser must validate LANGUAGE with strict BCP-47 regex and quote both Chromium flags.
    expect(browserScript).not.toContain("\r");
    expect(browserScript).toContain("^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    expect(browserScript).toContain('${PRIMARY_BCP47:+"--lang=$PRIMARY_BCP47"}');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    expect(browserScript).toContain('${ACCEPT_LANG_LIST:+"--accept-lang=$ACCEPT_LANG_LIST"}');

    // Mirror rakazo-browser's pure language-flag derivation logic across platforms (including Win32).
    const deriveBrowserLangFlags = (raw: string | undefined) => {
      const primary = (raw ?? "").split(":")[0]?.replaceAll("_", "-") ?? "";
      if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(primary)) return [];
      if (/^en$/i.test(primary)) return ["--lang=en-US", "--accept-lang=en-US,en"];
      const base = primary.split("-")[0] ?? primary;
      const parts = [primary];
      if (base !== primary) parts.push(base);
      if (!/^en$/i.test(base)) parts.push("en-US", "en");
      return [`--lang=${primary}`, `--accept-lang=${parts.join(",")}`];
    };

    expect(deriveBrowserLangFlags("zh_CN:zh")).toEqual([
      "--lang=zh-CN",
      "--accept-lang=zh-CN,zh,en-US,en",
    ]);
    expect(deriveBrowserLangFlags("zh_TW:zh")).toEqual([
      "--lang=zh-TW",
      "--accept-lang=zh-TW,zh,en-US,en",
    ]);
    expect(deriveBrowserLangFlags("en_US:en")).toEqual(["--lang=en-US", "--accept-lang=en-US,en"]);
    expect(deriveBrowserLangFlags("en")).toEqual(["--lang=en-US", "--accept-lang=en-US,en"]);
    for (const bad of [
      undefined,
      "",
      "zh-CN; rm -rf /",
      "-x",
      "en US",
      "toolongsubtag-abcdefghij",
    ]) {
      expect(deriveBrowserLangFlags(bad)).toEqual([]);
    }
  });
});
