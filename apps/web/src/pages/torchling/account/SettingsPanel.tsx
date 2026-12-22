import { useLingui } from "@lingui/react/macro";
import type { BotAvatarSet } from "@rakazo/contracts";
import { activeOrganizationForSpace, canManageOrganizationMembers } from "@rakazo/core";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ComputerDeviceSettings } from "../../../components/computers/ComputerDeviceSettings";
import { Notice } from "../../../components/Notice";
import { SettingsPageHeader } from "../../../components/settings/SettingsPageHeader";
import { OrganizationMembersSettings } from "../../../components/spaces/OrganizationMembersSettings";
import { VaultSettings } from "../../../components/vault/VaultSettings";
import { useQueryUserId, useSave, useSpaceQueries } from "../../../lib/query/query";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { organizationsQuery } from "../../../lib/spaces/organizations";
import { homeOrganization } from "../../../shell-v3/home-organization";
import { useWorkspaceHome } from "../../../shell-v3/workspace-context";
import { ModelSettingsOverlay } from "../../model-settings/ModelSettingsOverlay";
import { GeneralSettingsPanels } from "../../settings/AccountSettingsOverlay";
import { MemorySettingsOverlay } from "../../settings/MemorySettingsOverlay";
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

export function MembersPanel({ onBack }: { onBack: () => void }) {
  const { t } = useLingui();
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
      <OrganizationMembersSettings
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
  page: "general" | "models" | "vault" | "memory" | "voice" | "computer";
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
  const spaces = useQuery({ ...queries.spaces.list.queryOptions(), enabled: page !== "computer" });
  const style = useSave({
    save: (botAvatarSet: BotAvatarSet, client) => client.preferences.update({ botAvatarSet }),
    stale: [queries.me.key(), queries.spaces.list.key()],
    failed: t`无法更新 Bot 风格`,
  });
  if (page === "computer") return <ComputerDeviceSettings />;
  if (spaces.isError) return <ReadError retry={() => void spaces.refetch()} />;
  if (!spaces.data) return <Loading />;
  const access = workspaceControls(spaces.data.spaces);
  if (!access.showsSection(page)) {
    return (
      <p
        role="status"
        className="text-body text-muted-foreground"
      >{t`此项设置由企业统一管理。如需调整，请联系企业管理员。`}</p>
    );
  }
  switch (page) {
    case "models":
      return (
        <SpaceRpcProvider spaceId={access.home?.id ?? null}>
          <ModelSettingsOverlay
            embedded
            scope="account"
            showTorchlingRouter={access.accountAdmin}
            onClose={onClose}
          />
        </SpaceRpcProvider>
      );
    case "vault":
      if (access.governed && !access.home) return <ReadError retry={() => void spaces.refetch()} />;
      return (
        <SpaceRpcProvider spaceId={access.home?.id ?? null}>
          <VaultSettings scope={access.home ? "space" : "account"} onBusyChange={onBusyChange} />
        </SpaceRpcProvider>
      );
    case "memory":
      return <MemorySettingsOverlay onBusyChange={onBusyChange} />;
    case "voice":
      return (
        <div className="space-y-5">
          {access.governed ? (
            <div>
              <SectionHeading variant="heading">{t`企业语音`}</SectionHeading>
              <p className="mt-1 text-body-sm text-muted-foreground">{t`全体成员使用此处选定的语音。连接时请填写企业专用凭据。`}</p>
            </div>
          ) : null}
          <VoiceSettingsOverlay
            enterprise={access.governed}
            embedded
            scope="account"
            onClose={onClose}
            onBusyChange={onBusyChange}
          />
        </div>
      );
  }
  if (me.isError || (me.data && me.data.userId !== user.uid))
    return <ReadError retry={() => void me.refetch()} />;
  if (!me.data) return <Loading />;
  return (
    <GeneralSettingsPanels
      name={user.name}
      email={user.email}
      onEditAccount={onEditAccount}
      accountControls={access.accountAdmin}
      timezone={me.data.timezone}
      onTimezoneChange={
        access.accountAdmin
          ? async (timezone, client) => {
              const next = await client.preferences.update({ timezone });
              queryClient.setQueryData(queries.me.queryKey(), next);
            }
          : undefined
      }
      botAvatarSet={me.data.botAvatarSet}
      onBotAvatarSetChange={access.accountAdmin ? async (value) => style.run(value) : undefined}
    />
  );
}
