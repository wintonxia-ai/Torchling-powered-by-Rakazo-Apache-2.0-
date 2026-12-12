import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Spinner,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import {
  Blocks,
  Network,
  Workflow,
  BookOpen,
  BriefcaseBusiness,
  Layers3,
  LayoutTemplate,
  ScrollText,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { ErrorBoundary, SectionLoadFailed } from "../ErrorBoundary";
import type { CapabilitySection } from "./sections";
import { capabilityCenterName, capabilitySections, isCapabilitySection } from "./sections";

const icons = {
  integrations: Blocks,
  workflows: Workflow,
  "ai-organizations": Network,
  "enterprise-rules": ScrollText,
  "role-library": Layers3,
  skills: BookOpen,
  templates: LayoutTemplate,
  "role-workbench": BriefcaseBusiness,
};

export function CapabilityCenter({
  section,
  onSectionChange,
  onClose,
  children,
}: {
  section: CapabilitySection;
  onSectionChange: (section: CapabilitySection) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const mayLeave = () =>
    !document.querySelector('[data-testid="workflow-manager"][data-unsaved="true"]') ||
    window.confirm("放弃未保存的工作流修改？");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && mayLeave()) onClose();
      }}
    >
      <DialogContent
        size="2xl"
        showCloseButton={false}
        data-testid="capability-center"
        className="h-[816px] w-[1200px] max-h-[calc(100dvh-1.5rem)] max-w-[calc(100%-1.5rem)] transition-[opacity,transform] sm:max-h-[calc(100dvh-2rem)] sm:max-w-[calc(100%-2rem)]"
      >
        <Tabs
          value={section}
          onValueChange={(value) => {
            if (typeof value === "string" && isCapabilitySection(value) && mayLeave())
              onSectionChange(value);
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <DialogHeader className="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3 sm:px-6 md:grid-cols-[auto_minmax(0,1fr)_auto] md:py-4">
            <DialogTitle className="flex min-w-0 items-center gap-2.5 text-heading3 font-semibold">
              <img
                src="/yansheng/torchling-flame-v1.png"
                alt=""
                className="size-7 shrink-0 object-contain"
              />
              {capabilityCenterName}
            </DialogTitle>
            <TabsList
              aria-label="能力模块"
              className="order-last col-span-2 flex h-auto w-full min-w-0 flex-wrap justify-start gap-0.5 sm:justify-end md:order-none md:col-span-1 md:w-fit md:justify-self-end"
            >
              {capabilitySections.map(({ key, label }) => {
                const Icon = icons[key];
                return (
                  <TabsTrigger
                    value={key}
                    key={key}
                    className="shrink-0 px-1 text-caption sm:px-2 sm:text-body-sm"
                  >
                    <Icon aria-hidden className="hidden sm:block" />
                    {label}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            <DialogClose
              render={<Button size="icon-sm" variant="ghost" aria-label="关闭能力中心" />}
            >
              <X />
            </DialogClose>
          </DialogHeader>
          {capabilitySections.map(({ key }) => (
            <TabsContent
              key={key}
              value={key}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              {key === section && (
                <ErrorBoundary
                  key={key}
                  fallback={
                    <div className="flex items-center gap-1 p-5">
                      <SectionLoadFailed />
                      <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
                        刷新
                      </Button>
                    </div>
                  }
                >
                  <Suspense
                    fallback={
                      <div className="grid flex-1 place-items-center">
                        <Spinner aria-label="正在加载模块" />
                      </div>
                    }
                  >
                    {children}
                  </Suspense>
                </ErrorBoundary>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
