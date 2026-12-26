import type { ComponentPropsWithoutRef } from "react";
import { useCallback, useContext } from "react";
import type { To } from "react-router-dom";
import { Link, UNSAFE_NavigationContext, useInRouterContext } from "react-router-dom";

function hrefOf(to: To): string {
  return typeof to === "string" ? to : `${to.pathname ?? ""}${to.search ?? ""}${to.hash ?? ""}`;
}

/** In-app link: React Router inside a Router, native `<a>` in isolated tests. */
export function SpaLink({
  to,
  replace,
  state,
  ...rest
}: Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  to: To;
  replace?: boolean;
  state?: unknown;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) return <Link to={to} replace={replace} state={state} {...rest} />;
  return <a href={hrefOf(to)} {...rest} />;
}

/** Imperative in-app navigation with the same Router / hard-assign fallback. */
export function useSpaNavigate(): (href: string) => void {
  const inRouter = useInRouterContext();
  const navigation = useContext(UNSAFE_NavigationContext);
  return useCallback(
    (href: string) => {
      if (inRouter && navigation?.navigator) {
        navigation.navigator.push(href);
        return;
      }
      window.location.assign(href);
    },
    [inRouter, navigation],
  );
}
