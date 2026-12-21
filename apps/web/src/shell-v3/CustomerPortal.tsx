import { phaseZero } from "./runtime";

// This entry has no dependency on the employee session, directory, or router.
export function CustomerPortal() {
  return (
    <main
      data-customer-portal="closed"
      className="grid min-h-dvh place-items-center bg-background text-foreground"
    >
      <section className="rounded-2xl border border-border bg-card p-8 shadow-sm">
        <p className="text-heading3 font-semibold text-foreground">客户服务</p>
        <p role="status" className="mt-3 text-body text-muted-foreground">
          {phaseZero.customerPortal ? "当前项目不可用" : "客户通道暂未开放"}
        </p>
      </section>
    </main>
  );
}
