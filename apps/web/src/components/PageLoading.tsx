import { useLingui } from "@lingui/react/macro";
import { Spinner } from "@rakazo/ui-web";

export function WorkbenchLoading(props: React.ComponentPropsWithoutRef<"div">) {
  return (
    <div className="torch-workbench-loading" role="status" {...props}>
      正在打开工作台…
    </div>
  );
}

/** Show progress from the first frame, including session checks. */
export function PageLoading({
  screen,
  ...props
}: React.ComponentPropsWithoutRef<"div"> & { screen?: "login" | "workbench" }) {
  const { t } = useLingui();
  if (screen === "workbench") return <WorkbenchLoading {...props} />;
  return (
    <div className="grid h-full w-full flex-1 place-items-center bg-background" {...props}>
      <div
        className={
          screen
            ? "w-full max-w-sm rounded-2xl border bg-card p-6"
            : "rounded-xl border bg-card px-5 py-4"
        }
      >
        <span role="status" className="flex items-center gap-3 text-body text-muted-foreground">
          <Spinner
            className="size-5 text-muted-foreground motion-reduce:animate-none"
            aria-label={t`正在加载…`}
            aria-hidden
          />
          {screen === "login" ? "正在打开炬灵登录页…" : t`正在加载…`}
        </span>
        {screen && (
          <div className="mt-5 space-y-3" aria-hidden>
            <div className="h-9 rounded-lg bg-muted" />
            <div className="h-9 rounded-lg bg-muted" />
            <div className="h-2 w-1/2 rounded-full bg-muted" />
          </div>
        )}
      </div>
    </div>
  );
}
