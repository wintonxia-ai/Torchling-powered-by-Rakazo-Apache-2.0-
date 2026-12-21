import { desktopBridge } from "../../lib/platform/desktop";
import { ArchivedChats } from "../../pages/shell/sidebar/archived-chats";
import { ShellSidebar } from "../../pages/shell/sidebar/shell-sidebar";
import { SidebarRoster } from "../../pages/shell/sidebar/sidebar-roster";
import { SnoozedChats } from "../../pages/shell/sidebar/snoozed-chats";
import type { WorkbenchController } from "./use-workbench-controller";
export function LegacySidebar({
  sidebarScrollRef,
  rpc,
  session,
  createMenuOpen,
  setCreateMenuOpen,
  navigate,
  setOverlay,
  roster,
  groups,
  bots,
  botSections,
  spaces,
  archivedBots,
  archivedGroups,
  bootstrapMe,
  refreshBots,
  mainBotId,
  snoozeNow,
  snooze,
  collapsedSidebarSections,
  toggleSidebarSection,
  search,
  botsSidebarDensity,
  setPanel,
  mobileSidebarOpen,
  setMobileSidebarOpen,
  isMobileSidebar,
  sidebar,
  inGroup,
  active,
  activeGroup,
  dialogs,
  openSettings,
  openSpaceSettings,
  openSpaceChat,
  activeSnapshot,
  footerLogos,
  composer,
  rosterDrop,
  controls,
  chatMenu,
}: WorkbenchController) {
  return (
    <ShellSidebar
      controls={controls}
      scrollRef={sidebarScrollRef}
      isMobile={isMobileSidebar}
      mobileOpen={mobileSidebarOpen}
      setMobileOpen={setMobileSidebarOpen}
      density={botsSidebarDensity}
      collapsed={sidebar.collapsed}
      mini={sidebar.mini}
      setCollapsedPref={sidebar.setCollapsedPref}
      createMenuOpen={createMenuOpen}
      setCreateMenuOpen={setCreateMenuOpen}
      search={search}
      bots={bots}
      groups={groups}
      collapsedSidebarSections={collapsedSidebarSections}
      toggleSidebarSection={toggleSidebarSection}
      setPanel={setPanel}
      navigate={navigate}
      setNewSpaceOpen={dialogs.setNewSpaceOpen}
      setCreateBotOpen={dialogs.setCreateBotOpen}
      chatMenu={chatMenu}
      roster={
        <SidebarRoster
          mainBotId={mainBotId}
          mini={sidebar.mini}
          sidebarGroups={sidebar.sidebarGroups}
          collapsedSidebarSections={collapsedSidebarSections}
          bootstrapMe={bootstrapMe}
          botSections={botSections}
          spaces={spaces}
          rosterDropKey={rosterDrop.rosterDropKey}
          setRosterDropKey={rosterDrop.setRosterDropKey}
          rosterDropAction={rosterDrop.rosterDropAction}
          applyRosterDrop={rosterDrop.applyRosterDrop}
          openSpaceChat={openSpaceChat}
          openSpaceSettings={openSpaceSettings}
          setRenameSectionTarget={dialogs.setRenameSectionTarget}
          setDeleteSectionTarget={dialogs.setDeleteSectionTarget}
          toggleSidebarSection={toggleSidebarSection}
          inGroup={inGroup}
          active={active}
          activeGroup={activeGroup}
          botsSidebarDensity={botsSidebarDensity}
          dismissedRunErrorIds={composer.dismissedRunErrorIds}
          displayedRunError={composer.displayedRunError}
          draggedBotId={rosterDrop.draggedBotId}
          setDraggedBotId={rosterDrop.setDraggedBotId}
          chatMenu={chatMenu}
          reorderRosterBot={roster.reorderRosterBot}
          activeSnapshot={activeSnapshot}
        />
      }
      archived={
        <>
          <SnoozedChats
            snoozed={sidebar.snoozed}
            showSpaceSearch={search.showSpaceSearch}
            now={snoozeNow}
            snooze={snooze}
            openSpaceChat={openSpaceChat}
          />
          <ArchivedChats
            archivedBots={archivedBots}
            archivedGroups={archivedGroups}
            showSpaceSearch={search.showSpaceSearch}
            rpc={rpc}
            refreshBots={refreshBots}
            setDeleteTarget={dialogs.setDeleteTarget}
            setDeleteGroupTarget={dialogs.setDeleteGroupTarget}
          />
        </>
      }
      footerLogos={footerLogos}
      user={session.data?.user}
      navLinks={desktopBridge() ? [] : (bootstrapMe?.navLinks ?? [])}
      openSettings={openSettings}
      openIntegrations={() =>
        setOverlay({
          kind:
            import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1"
              ? "templates"
              : "integrations",
        })
      }
      openSkills={() => setOverlay({ kind: "skills" })}
      openCollaboration={
        import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1"
          ? () => setOverlay({ kind: "collaboration" })
          : undefined
      }
      openAgentImport={() => setOverlay({ kind: "import" })}
      openSpaceChat={openSpaceChat}
    />
  );
}
