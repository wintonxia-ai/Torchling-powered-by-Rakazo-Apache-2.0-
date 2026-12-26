import { useLingui } from "@lingui/react/macro";
import { activeOrganizationForSpace, canManageOrganizationMembers } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { SettingsPageHeader } from "../../../components/settings/SettingsPageHeader";
import { SettingsGroup, SettingsListRow } from "../../../components/settings/SettingsRows";
import { OrganizationMembersSettings } from "../../../components/spaces/OrganizationMembersSettings";
import { VaultSettings } from "../../../components/vault/VaultSettings";
import { useQueryUserId, useSpaceQueries } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { organizationsQuery } from "../../../lib/spaces/organizations";
import { useEnterpriseAdmin } from "../../../shell-v3/enterprise-access";
import { homeOrganization } from "../../../shell-v3/home-organization";
import { useWorkspaceHome } from "../../../shell-v3/workspace-context";
import { GeneralSettingsPanels } from "../../settings/AccountSettingsOverlay";
import { MemorySettingsOverlay } from "../../settings/MemorySettingsOverlay";
import { ProactiveQuietHoursPanel } from "../../settings/ProactiveQuietHoursPanel";
import { VoiceSettingsOverlay } from "../../settings/VoiceSettingsOverlay";
import { workspaceControls } from "../../shell/workspace-controls";
import type { AccountActions } from "./AccountPanel";

function Loading() {
  const { t } = useLingui();
  return <p className="text-body-sm text-muted-foreground" role="status">{t`正在加载…`}</p>;
}

function ReadError({ retry }: { retry: () => void }) {
  const { t } = useLingui();
  return (
    <Notice tone="error">
      {t`无法加载设置`}
      <Button variant="text" size="sm" onClick={retry}>{t`重试`}</Button>
    </Notice>
  );
}

export function MembersPanel({
  onBack,
  lifecycleSpace,
}: {
  onBack: () => void;
  lifecycleSpace?: string;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const list = useQuery(organizationsQuery(useQueryUserId()));
  const home = useWorkspaceHome();
  const organization =
    home === undefined ? activeOrganizationForSpace(list.data) : homeOrganization(list.data, home);
  if (list.isError || !organization) {
    return (
      <div className="space-y-6">
        <SettingsPageHeader title={t`邀请成员`} onBack={onBack} />
        {list.isPending ? (
          <Loading />
        ) : list.isError ? (
          <ReadError retry={() => void list.refetch()} />
        ) : (
          <Notice tone="warning">
            {t`未找到私人空间所属的组织，暂时无法邀请成员。`}{" "}
            <Button variant="text" size="sm" onClick={() => void list.refetch()}>{t`重试`}</Button>
          </Notice>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {!lifecycleSpace && canManageOrganizationMembers(organization) && (
        <Button
          type="button"
          variant="text"
          size="sm"
          className="gap-1"
          onClick={() => void navigate("/w/manage/members")}
        >
          前往成员管理
          <ExternalLink aria-hidden className="size-3.5" />
        </Button>
      )}
      <OrganizationMembersSettings
        lifecycleSpace={lifecycleSpace}
        key={organization.id}
        organization={organization}
        onBack={onBack}
      />
      {!canManageOrganizationMembers(organization) ? (
        <p className="text-body-sm text-muted-foreground">{t`请联系组织所有者或管理员邀请成员。`}</p>
      ) : null}
    </div>
  );
}

type PanelProps = {
  page: "general" | "vault" | "memory" | "voice";
  user: AccountActions["user"];
  onEditAccount: () => void;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
};

export function SettingsPanel({ page, user, onEditAccount, onBusyChange, onClose }: PanelProps) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const me = useQuery({
    ...queries.me.queryOptions(),
    enabled: page === "general",
  });
  const spaces = useQuery(queries.spaces.list.queryOptions());
  const navigate = useNavigate();
  const admin = useEnterpriseAdmin(user.uid);
  function go(path: string) {
    onClose();
    void navigate(path);
  }
  if (spaces.isError) return <ReadError retry={() => void spaces.refetch()} />;
  if (!spaces.data) return <Loading />;
  const access = workspaceControls(spaces.data.spaces);
  if (
    page !== "general" &&
    page !== "vault" &&
    page !== "voice" &&
    page !== "memory" &&
    (!admin || !access.showsSection(page))
  ) {
    return (
      <p
        role="status"
        className="text-body text-muted-foreground"
      >{t`此项设置由企业统一管理。如需调整，请联系企业管理员。`}</p>
    );
  }
  switch (page) {
    case "vault":
      if (!access.home) return <ReadError retry={() => void spaces.refetch()} />;
      return (
        <SpaceRpcProvider spaceId={access.home?.id ?? null}>
          <VaultSettings
            scope={access.home ? "space" : "account"}
            personalShared={access.governed || Boolean(access.home)}
            onBusyChange={onBusyChange}
          />
        </SpaceRpcProvider>
      );
    case "memory":
    case "voice":
      return (
        <SpaceRpcProvider
          key={user.uid}
          spaceId={access.governed ? (access.home?.id ?? null) : null}
        >
          {page === "memory" ? (
            <MemorySettingsOverlay enterprise={access.governed} onBusyChange={onBusyChange} />
          ) : (
            <VoiceSettingsOverlay
              enterprise={access.governed}
              embedded
              scope={access.governed ? "org" : "account"}
              onClose={onClose}
              onBusyChange={onBusyChange}
            />
          )}
        </SpaceRpcProvider>
      );
  }
  if (me.isError || (me.data && me.data.userId !== user.uid))
    return <ReadError retry={() => void me.refetch()} />;
  if (!me.data) return <Loading />;
  return (
    <div className="space-y-6">
      <GeneralSettingsPanels
        name={user.name}
        email={user.email}
        onEditAccount={onEditAccount}
        accountControls={false}
        timezone={me.data.timezone}
        onTimezoneChange={
          access.accountAdmin
            ? async (timezone, client) => {
                const next = await client.preferences.update({ timezone });
                queryClient.setQueryData(queries.me.queryKey(), next);
              }
            : undefined
        }
      />
      {access.governed && <ProactiveQuietHoursPanel />}
      <SettingsGroup>
        {admin && (
          <SettingsListRow label={t`智能权限`} onClick={() => go("/w/manage/permissions")} />
        )}
        <SettingsListRow
          label={t`本机电脑与本地工具`}
          onClick={() => go("/w/capability/harness")}
        />
      </SettingsGroup>
    </div>
  );
}
