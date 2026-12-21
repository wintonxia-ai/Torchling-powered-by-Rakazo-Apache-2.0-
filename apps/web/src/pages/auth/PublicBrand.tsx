import { Button } from "@rakazo/ui-web";
import { Moon, Sun } from "lucide-react";
import { setUiAppearance } from "../../lib/preferences/ui-appearance";

export function PublicAppearance() {
  return (
    <Button
      type="button"
      variant="floating"
      size="icon-lg"
      className="app-no-drag rounded-full text-foreground focus-visible:ring-2 focus-visible:ring-tone-jade"
      onClick={() =>
        setUiAppearance(document.documentElement.dataset.theme === "light" ? "dark" : "light")
      }
    >
      <Sun className="hidden dark:block" aria-hidden="true" />
      <Moon className="dark:hidden" aria-hidden="true" />
      <span className="sr-only dark:hidden">切换到深色</span>
      <span className="sr-only hidden dark:block">切换到浅色</span>
    </Button>
  );
}

export function PublicLandscape() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <img
        src="/yansheng/torchling/torchling-landscape.webp"
        alt=""
        className="size-full object-cover opacity-20 dark:opacity-70"
      />
      <div className="absolute inset-0 bg-linear-to-b from-background/30 via-background/20 to-background/90" />
    </div>
  );
}

export function AuthBrand() {
  return (
    <aside
      aria-hidden="true"
      className="hidden flex-col items-center justify-center gap-3 self-center lg:flex"
    >
      <img
        src="/yansheng/torchling/torchling-mascot.png"
        width={320}
        height={320}
        className="w-72 object-contain"
        alt=""
      />
      <span className="text-heading1 font-semibold tracking-tight">让智慧成为组织的力量</span>
      <span className="text-body-lg tracking-widest text-tone-gold">AI 数字员工组织平台</span>
    </aside>
  );
}
