import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { PaneLayout } from "../src/shell-v3/workbench/columns";
import {
  CompanionDirectory,
  CompanionSession,
  useVisualComposer,
  VisualChatTools,
  VisualMessage,
} from "../src/shell-v3/workbench/companion-session";
import {
  WorkbenchDocPaneProvider,
  WorkbenchRightPaneHost,
} from "../src/shell-v3/workbench/doc-pane-context";
import "../src/styles.css";

const sessionId = "session_01";
const mode = new URLSearchParams(location.search).get("gallery");
const group = mode === "group";
const finalId = "11111111-1111-4111-8111-111111111111";
const recipeId = "22222222-2222-4222-8222-222222222222";
function Gallery() {
  return (
    <div className="torch-main-canvas mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4 p-3 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:gap-6">
        <div className="flex w-full min-w-0 max-w-[480px] flex-col items-start">
          <VisualMessage
            card={{
              sessionId,
              status: "draft",
              stateVersion: 2,
              currentRoundNo: 2,
              title: "视觉方案",
              elementTags: ["山景", "日落"],
              previewUrl:
                "/api/v1/torchling/visual-studio/sessions/session_01/drafts/draft_01/preview",
            }}
          />
        </div>
        <div className="flex w-full min-w-0 max-w-[480px] flex-col items-start">
          <VisualMessage
            card={{
              sessionId: "session_02",
              status: "approved",
              stateVersion: 4,
              currentRoundNo: 2,
              approvedRoundNo: 2,
              title: "视觉方案",
              ...(group
                ? { finalDocAssetId: finalId, recipeDocAssetId: recipeId }
                : { finalEntryId: finalId, recipeEntryId: recipeId }),
            }}
          />
        </div>
      </div>
      <div data-composer-stack="" className="relative shrink-0">
        <VisualChatTools />
        <div className="relative z-30 -mt-7">
          <div data-testid="composer-bar" className="flex rounded-xl bg-card p-3">
            <textarea
              aria-label="修改要求"
              placeholder="输入修改要求"
              rows={1}
              className="min-w-0 flex-1 resize-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
function Conversation() {
  const visual = useVisualComposer();
  return (
    <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3 pt-16">
      <VisualMessage
        card={{
          sessionId,
          status: "draft",
          stateVersion: 1,
          currentRoundNo: 1,
          title: "视觉方案",
          previewUrl: "/api/v1/torchling/visual-studio/sessions/session_01/drafts/draft_01/preview",
        }}
      />
      <div className="mt-auto">{visual.tray}</div>
      <div data-testid="composer-bar" className="flex gap-2 rounded-lg border p-2">
        <textarea aria-label="修改要求" className="min-w-0 flex-1" />
        <button type="button" disabled={!visual.consume} onClick={() => void visual.submit("")}>
          发送
        </button>
      </div>
    </section>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    {mode ? (
      <div className="min-h-screen bg-background text-foreground">
        <WorkbenchDocPaneProvider>
          <CompanionSession
            userId="user"
            orgId="org"
            scopeId={group ? "group" : "thread"}
            botId={group ? undefined : "bot"}
            spaceId="space"
          >
            <Gallery />
          </CompanionSession>
        </WorkbenchDocPaneProvider>
      </div>
    ) : (
      <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
        <div className="hidden w-[68px] shrink-0 border-e xl:block" />
        <PaneLayout>
          <CompanionDirectory unreadCount={3}>
            <aside
              data-testid="directory"
              className="hidden w-(--desk-left) shrink-0 border-e p-3 pt-16 xl:block"
            >
              会话目录
            </aside>
          </CompanionDirectory>
          <WorkbenchDocPaneProvider>
            <CompanionSession
              userId="user"
              orgId="org"
              scopeId="thread"
              botId="bot"
              spaceId="space"
            >
              <Conversation />
              <WorkbenchRightPaneHost>
                <aside data-testid="details" className="hidden xl:block">
                  助手详情
                </aside>
              </WorkbenchRightPaneHost>
            </CompanionSession>
          </WorkbenchDocPaneProvider>
        </PaneLayout>
      </div>
    )}
  </QueryClientProvider>,
);
