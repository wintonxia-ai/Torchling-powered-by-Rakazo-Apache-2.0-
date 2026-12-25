export const SIGN_IN_DOCS_LINK_LABEL = "产品文档";
export const SIGN_IN_DOCS_LINK_URL = "https://www.torchling.com/docs/";

export type SignInCrossLinkItem =
  | {
      readonly id: "home" | "link" | "docs";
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
  { id: "docs", label: SIGN_IN_DOCS_LINK_LABEL, href: SIGN_IN_DOCS_LINK_URL },
] as const;

export function SignInCrossLinks() {
  return (
    <nav
      lang="zh-CN"
      aria-label="炬灵生态入口"
      data-testid="sign-in-cross-links"
      className="torch-signin-dock"
    >
      <ul className="torch-signin-dock-list">
        {SIGN_IN_EQUAL_CROSS_LINKS.map((item) => (
          <li key={item.id} className="torch-signin-dock-item">
            {item.current ? (
              <span aria-current="page" className="torch-signin-dock-current">
                <span className="torch-signin-dock-dot" aria-hidden="true" />
                {item.label}
              </span>
            ) : (
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="torch-signin-dock-link"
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
