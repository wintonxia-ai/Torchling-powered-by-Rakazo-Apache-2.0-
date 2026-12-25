import { useLingui } from "@lingui/react/macro";
import { Button, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { SETTINGS_CONTENT_WIDTH } from "../../../components/settings/SettingsRows";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { authClient } from "../../../lib/auth/auth";
import { useSignOut } from "../../../lib/auth/sign-out";
import { useSpaceQueries } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { useEnterpriseAdmin } from "../../../shell-v3/enterprise-access";
import type { SettingsPage } from "../../../shell-v3/settings-registry";
import { settingsRegistry } from "../../../shell-v3/settings-registry";
import { useWorkspace } from "../../../shell-v3/workspace-context";
import { workspaceControls } from "../../shell/workspace-controls";
import type { AccountActions } from "./AccountPanel";
import { AccountPanel } from "./AccountPanel";
import { MembersPanel, SettingsPanel } from "./SettingsPanel";

type DialogProps = AccountActions & {
  initialPage: SettingsPage | "members";
  singleSignOut?: boolean;
  onClose: () => void;
};

export default function SettingsDialog(props: DialogProps) {
  return (
    <SpaceRpcProvider spaceId={null}>
      <AccountSettings {...props} />
    </SpaceRpcProvider>
  );
}

export function SettingsRoute({ page, uid }: { page: DialogProps["initialPage"]; uid: string }) {
  const { data, isPending } = authClient.useSession();
  const { logOut, signingOut } = useSignOut("/sign-in", toast.error);
  const { lastMessages } = useWorkspace();
  const navigate = useNavigate();
  const user = data?.user;
  if (isPending)
    return (
      <p role="status" className="p-5">
        正在打开设置…
      </p>
    );
  if (!user || user.id !== uid) return <Notice tone="error">登录状态已变化，请重新登录。</Notice>;
  return (
    <SpaceRpcProvider spaceId={null}>
      <AccountSettings
        initialPage={page}
        onNavigate={(next) => void navigate(`/w/settings/${next}`)}
        user={{ uid, name: user.name, email: user.email, image: user.image ?? null }}
        onClose={() => void navigate(lastMessages)}
        onSignOut={logOut}
        signingOut={signingOut}
        singleSignOut
      />
    </SpaceRpcProvider>
  );
}

function AccountSettings({
  initialPage,
  onClose,
  singleSignOut,
  onNavigate,
  ...account
}: DialogProps & {
  onNavigate?: (page: DialogProps["initialPage"]) => void;
}) {
  const { t } = useLingui();
  const spaces = useQuery(useSpaceQueries().spaces.list.queryOptions());
  const access = spaces.data && workspaceControls(spaces.data.spaces);
  const admin = useEnterpriseAdmin(account.user.uid);
  const sections = settingsRegistry.filter(
    ([id]) =>
      id === "account" ||
      id === "general" ||
      id === "vault" ||
      id === "voice" ||
      id === "memory" ||
      (admin && id !== "models" && id !== "computer" && access?.showsSection(id)),
  );
  const [selected, select] = useState(initialPage);
  const page = onNavigate ? initialPage : selected;
  const setPage = onNavigate ?? select;
  const [busy, setBusy] = useState(false);
  const blocked = busy || account.signingOut;
  if (page === "computer") return <Navigate replace to="/w/capability/harness" />;
  if (page === "models")
    return <Navigate replace to={admin ? "/w/manage/permissions" : "/w/settings/general"} />;
  if (
    !admin &&
    page !== "vault" &&
    page !== "voice" &&
    page !== "memory" &&
    page !== "general" &&
    page !== "account"
  )
    return <Navigate replace to="/w/settings/general" />;
  const members = page === "members";
  const contentWidth = page === "memory" ? "" : `mx-auto ${SETTINGS_CONTENT_WIDTH}`;
  const title = members ? t`邀请成员` : settingsRegistry.find(([id]) => id === page)?.[1];
  const openAccount = () => setPage("account");
  const panels = (
    <>
      {!members ? (
        <nav
          aria-label={t`设置分类`}
          className="grid shrink-0 grid-cols-4 gap-1 overflow-y-auto border-b bg-sidebar p-2 md:flex md:w-[210px] md:flex-col md:border-e md:border-b-0 md:px-2.5 md:py-3.5"
        >
          {sections.map(([id, label]) => (
            <Button
              type="button"
              key={id}
              size="lg"
              variant="ghost"
              aria-current={page === id ? "page" : undefined}
              className="px-1 text-muted-foreground aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground md:justify-start md:px-3"
              disabled={blocked}
              onClick={() => setPage(id)}
            >
              {label}
            </Button>
          ))}
        </nav>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          key={page}
          className={
            page === "memory"
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : "rk-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-7"
          }
        >
          <div className={contentWidth || "contents"}>
            {page === "members" ? (
              <MembersPanel onBack={openAccount} />
            ) : page === "account" ? (
              <AccountPanel
                {...account}
                singleSignOut={singleSignOut}
                onInvite={admin ? () => setPage("members") : undefined}
              />
            ) : (
              <SettingsPanel
                page={page}
                user={account.user}
                onEditAccount={openAccount}
                onBusyChange={setBusy}
                onClose={onClose}
              />
            )}
          </div>
        </div>
      </div>
    </>
  );
  if (onNavigate)
    return (
      <main aria-label={t`设置`} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <h1 className="border-b px-5 py-4 text-heading3 font-semibold">
          {t`设置`} · {title}
        </h1>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">{panels}</div>
      </main>
    );
  return (
    <TorchlingModal
      size="lg"
      title={t`设置`}
      subtitle={title}
      layout="settings"
      closeLabel={t`关闭设置`}
      busy={blocked}
      onClose={onClose}
    >
      {panels}
    </TorchlingModal>
  );
}
