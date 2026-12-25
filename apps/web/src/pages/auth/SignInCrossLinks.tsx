export type SignInCrossLinkItem =
  | {
      readonly id: "home" | "link" | "explore" | "docs";
      readonly label: string;
      readonly href: string;
      readonly current?: false;
    }
  | {
      readonly id: "sign-in";
      readonly label: string;
      readonly current: true;
    };

export const SIGN_IN_EQUAL_CROSS_LINKS: readonly SignInCrossLinkItem[] = [
  { id: "home", label: "炬灵主页", href: "https://www.torchling.com/" },
  { id: "sign-in", label: "进入炬灵", current: true },
  { id: "link", label: "进入炬联", href: "https://link.torchling.com/" },
  { id: "explore", label: "了解炬灵", href: "https://www.torchling.com/explore/" },
  { id: "docs", label: "公开文档", href: "https://www.torchling.com/docs/" },
] as const;

export function SignInCrossLinks() {
  return (
    <nav
      lang="zh-CN"
      aria-label="炬灵生态入口"
      data-testid="sign-in-cross-links"
      className="mx-auto w-full max-w-5xl px-4 pb-6"
    >
      <ul className="mx-auto flex w-fit max-w-full list-none flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-border/60 bg-card/75 px-3 py-2 text-body-sm shadow-xs backdrop-blur-md">
        {SIGN_IN_EQUAL_CROSS_LINKS.map((item) => (
          <li key={item.id} className="shrink-0">
            {item.current ? (
              <span
                aria-current="page"
                className="inline-flex select-none items-center gap-1.5 whitespace-nowrap rounded-full bg-tone-gold/15 px-3 py-1 font-medium text-foreground ring-1 ring-tone-gold/35"
              >
                <span className="size-1.5 rounded-full bg-tone-gold" aria-hidden="true" />
                {item.label}
              </span>
            ) : (
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center whitespace-nowrap rounded-full px-3 py-1 text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tone-jade"
              >
                {item.label}
              </a>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
