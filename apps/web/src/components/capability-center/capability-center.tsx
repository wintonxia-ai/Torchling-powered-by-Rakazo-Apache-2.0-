import { Button, Spinner, Tabs, TabsContent, TabsList, TabsTrigger } from "@rakazo/ui-web";
import {
  Blocks,
  BookOpen,
  BriefcaseBusiness,
  Layers3,
  LayoutTemplate,
  Network,
  ScrollText,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { ErrorBoundary, SectionLoadFailed } from "../ErrorBoundary";
import { TorchlingModal, useTorchlingConfirm } from "../TorchlingModal";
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
  const { confirmAction, confirmationModal } = useTorchlingConfirm();
  const leave = (accept: () => void) =>
    confirmAction(
      "放弃未保存的工作流修改？",
      accept,
      Boolean(document.querySelector('[data-testid="workflow-manager"][data-unsaved="true"]')),
    );
  return (
    <TorchlingModal
      title={capabilityCenterName}
      size="xl"
      layout="reader"
      onClose={() => leave(onClose)}
      closeLabel="关闭能力中心"
    >
      {confirmationModal}
      <Tabs
        value={section}
        onValueChange={(value) => {
          if (typeof value === "string" && isCapabilitySection(value))
            leave(() => onSectionChange(value));
        }}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="border-b p-3" data-testid="capability-center">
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
        </div>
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
    </TorchlingModal>
  );
}
