// Runs before first paint, as a file because the app's CSP blocks inline scripts.
(() => {
  const key = "rakazo.uiAppearance";
  const readPreference = () => {
    try {
      const stored = localStorage.getItem(key);
      if (stored === "system" || stored === "light" || stored === "dark") return stored;
    } catch {
      // Storage may be unavailable in a private browsing context.
    }
    return "dark";
  };
  const root = document.documentElement;
  root.dataset.torchlingTheme = "v3";
  const media =
    typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;
  const apply = (preference) => {
    const theme = preference === "system" ? (media?.matches ? "light" : "dark") : preference;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    // Only a fallback while CSS loads. The palette owns the background after first paint.
    const background = theme === "light" ? "#faf9f7" : "#0f1115";
    root.style.backgroundColor = `var(--background, ${background})`;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const neutral = theme === "light" ? "#ffffff" : "#0a0a0a";
      meta.setAttribute(
        "content",
        typeof matchMedia === "function" && matchMedia("(forced-colors: active)").matches
          ? neutral
          : background,
      );
    }
  };
  apply(readPreference());
  // The independent customer entry never starts the employee preference listener.
  if (
    media &&
    typeof location !== "undefined" &&
    /^\/portal\/customer(?:\/|$)/i.test(location.pathname)
  ) {
    media.addEventListener("change", () => {
      if (readPreference() === "system") apply("system");
    });
  }
  // macOS draws regular text at 420 (see --font-weight-normal); iPads report a Mac platform too.
  const nav = typeof navigator === "object" ? navigator : undefined;
  if (nav && /^Mac/.test(nav.platform || "") && !(nav.maxTouchPoints > 1)) {
    document.documentElement.dataset.os = "mac";
  }
})();
