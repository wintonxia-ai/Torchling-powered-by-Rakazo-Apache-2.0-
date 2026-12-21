import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";

const trailing = new WeakSet<Query>();

// Join an opening read. A later change during a read needs one fresh result after
// it settles, but must never resurrect a query left behind by navigation or revocation.
export function refreshActive(
  client: QueryClient,
  queryKey: QueryKey,
  { initial = false, exact = false }: { initial?: boolean; exact?: boolean } = {},
) {
  for (const query of client.getQueryCache().findAll({ queryKey, exact, type: "active" })) {
    const invalidate = () =>
      client.invalidateQueries(
        { queryKey: query.queryKey, exact: true, type: "active" },
        { cancelRefetch: false },
      );
    if (!initial && query.state.fetchStatus === "fetching") {
      if (trailing.has(query)) continue;
      trailing.add(query);
      void invalidate().then(() => {
        trailing.delete(query);
        if (query.isActive()) void invalidate();
      });
    } else void invalidate();
  }
}
