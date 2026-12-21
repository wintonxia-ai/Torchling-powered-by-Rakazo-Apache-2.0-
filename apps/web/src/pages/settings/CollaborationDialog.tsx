import { Button, Dialog, DialogClose, DialogContent, DialogTitle } from "@rakazo/ui-web";
import {
  BriefcaseBusiness,
  ClipboardCheck,
  ContactRound,
  FolderPlus,
  PanelsTopLeft,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { CompanyWorkspacesPage } from "../auth/CompanyWorkspacesPage";

const sections = [
  { id: "workspaces", label: "我的空间", icon: PanelsTopLeft },
  { id: "project", label: "项目空间申请", icon: FolderPlus },
  { id: "bot", label: "公共 AI 岗位申请", icon: BriefcaseBusiness },
  { id: "directory", label: "成员通讯录", icon: ContactRound },
  { id: "approvals", label: "审批", icon: ClipboardCheck },
] as const;

export function CollaborationDialog({ onClose }: { onClose: () => void }) {
  const [admin, setAdmin] = useState(false);
  const [section, setSection] = useState<(typeof sections)[number]["id"]>("workspaces");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        className="flex h-[min(760px,calc(100%-2rem))] max-h-[calc(100%-2rem)] w-[min(936px,calc(100%-2rem))] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-h-[calc(100%-5rem)] sm:max-w-[936px]"
      >
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="协作管理分类"
            className="flex shrink-0 flex-wrap md:flex-nowrap gap-1 border-b border-border bg-sidebar p-3 md:w-[200px] md:flex-col md:border-e md:border-b-0 md:py-4"
          >
            {sections
              .filter((item) => admin || item.id !== "approvals")
              .map(({ id, label, icon: Icon }) => (
                <Button
                  key={id}
                  variant="ghost"
                  aria-current={section === id ? "page" : undefined}
                  className={`min-w-0 justify-start gap-2.5 rounded-lg px-2.5 text-body font-normal ${section === id ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`}
                  onClick={() => setSection(id)}
                >
                  <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                  {label}
                </Button>
              ))}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4 sm:px-8">
              <DialogTitle className="text-heading3 font-semibold">协作管理</DialogTitle>
              <DialogClose
                render={<Button variant="ghost" size="icon" aria-label="关闭协作管理" />}
              >
                <XIcon />
              </DialogClose>
            </header>
            <div className="rk-scroll min-h-0 overflow-y-auto overscroll-contain px-6 py-5 sm:px-8">
              <CompanyWorkspacesPage
                onAdmin={setAdmin}
                embedded
                section={section}
                onSection={setSection}
              />
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
