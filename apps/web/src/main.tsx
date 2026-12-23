import { installPreloadGuard, recoverChunkError } from "./lib/platform/preload-guard";
import { isCustomerPath, isWorkbenchPath } from "./shell-v3/runtime";
import "./styles.css";

installPreloadGuard();

// Never include URL, stack, message or rejection reason in the fallback log.
window.addEventListener("unhandledrejection", () =>
  console.error("Unhandled application rejection"),
);
window.addEventListener("error", () => console.error("Uncaught application error"));

async function start() {
  if (isCustomerPath(window.location.pathname)) {
    await Promise.all([import("react-dom/client"), import("./shell-v3/CustomerPortal")]).then(
      ([{ createRoot }, { CustomerPortal }]) => {
        createRoot(document.getElementById("root")!).render(<CustomerPortal />);
      },
    );
  } else {
    if (isWorkbenchPath(window.location.pathname)) {
      // Show the same placeholder before the employee bundle and translations arrive.
      const status = document.createElement("div");
      status.className = "torch-workbench-loading";
      status.setAttribute("role", "status");
      status.textContent = "正在打开工作台…";
      document.getElementById("root")?.replaceChildren(status);
    }
    await import("./employee-root");
  }
}

void start().catch((cause: unknown) => {
  if (recoverChunkError(cause)) return;
  console.error("Application startup failed");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className =
    "fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg bg-primary px-4 py-3 text-primary-foreground";
  retry.textContent = "加载失败，点击重试";
  retry.addEventListener("click", () => window.location.reload());
  document.getElementById("root")?.replaceChildren(retry);
});
