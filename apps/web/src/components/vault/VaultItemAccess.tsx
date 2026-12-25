import { useLingui } from "@lingui/react/macro";
import type { VaultKind, VaultPolicy } from "@rakazo/contracts";
import { VaultPolicy as Policies } from "@rakazo/contracts";
import { vaultAccessControls, vaultBotChoices } from "@rakazo/core";
import { vaultPolicyLabels } from "@rakazo/i18n/vault";
import { ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import type { AgentAccess } from "../integrations/agent-access";
import { AgentAccessControl } from "../integrations/agent-access";
import { useOwnSpaces } from "../integrations/space-availability";

/**
 * The bots an item can be limited to: this Space's, or with `everySpace` those of every Space that
 * uses the account vault, each named with its Space once the member has two. Undefined until
 * loaded, null if they, or archived ones it is limited to, can't be read. An archived bot the item
 * is limited to is named so, as restoring it brings the choice back.
 */
export function useVaultBots(enabled: boolean, chosen: string[] = [], everySpace = false) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const severalSpaces = useOwnSpaces().length > 1;
  const everywhere = useQuery({
    ...queries.vault.bots.queryOptions(),
    enabled: enabled && everySpace,
  });
  const { data, isError } = useQuery({
    ...queries.bots.list.queryOptions(),
    enabled: enabled && !everySpace,
  });
  // Archived bots are listed apart; without them, a chosen one can't be shown, so no choice is
  // offered (`vaultAccessControls`) and the choice stays as saved.
  const archived = useQuery({
    ...queries.bots.listArchived.queryOptions(),
    enabled: enabled && !everySpace && chosen.length > 0,
  });
  const archivedName = (name: string) => `${name} · ${t`Archived`}`;
  if (everySpace) {
    if (everywhere.isError && !everywhere.data) return null;
    const bots = everywhere.data?.map(({ archived, spaceName, ...bot }) => ({
      ...bot,
      archivedAt: archived || undefined,
      ...(severalSpaces ? { spaceName } : {}),
    }));
    return (
      bots &&
      vaultBotChoices(
        bots.filter((bot) => !bot.archivedAt),
        bots.filter((bot) => bot.archivedAt),
        chosen,
        archivedName,
      )
    );
  }
  if (isError && !data) return null;
  if (enabled && chosen.length > 0) {
    // Not listed until they are known, or the item would read as limited to no bots meanwhile;
    // and unreadable if a chosen one can't be named, as for the bots' own list.
    if (archived.isPending) return undefined;
    if (archived.isError && data && chosen.some((id) => !data.some((bot) => bot.id === id)))
      return null;
  }
  return data && vaultBotChoices(data, archived.data ?? [], chosen, archivedName);
}

export const PERSONAL_VAULT_SHARED_COPY = "由我私人空间下所有个人助手共享";

export function VaultItemAccess({
  kind,
  policy,
  access,
  note,
  everySpace,
  personalShared = false,
  disabled,
  onChange,
  onAccessChange,
}: {
  kind: VaultKind;
  policy: VaultPolicy;
  /** Which bots may use it; left out on a server that can't limit an item to chosen bots. */
  access?: AgentAccess;
  /** Said under the bots when only some may use it, or when this Space's can't be chosen. */
  note?: string;
  everySpace?: boolean;
  /** When true, hide per-bot selection and display the personal-space sharing notice. */
  personalShared?: boolean;
  disabled?: boolean;
  onChange: (next: VaultPolicy) => void;
  onAccessChange: (next: AgentAccess) => void;
}) {
  const { t } = useLingui();
  const labels = vaultPolicyLabels();
  // As the item was saved, so an archived bot let go of stays in the list until saving. Taken
  // when the bots are first offered, which may be after this opened.
  const [saved, setSaved] = useState(access && (access.allBots ? [] : access.botIds));
  if (!saved && access) setSaved(access.allBots ? [] : access.botIds);
  const bots = useVaultBots(Boolean(access) && !personalShared, saved, everySpace) ?? [];
  const controls = vaultAccessControls({ kind, policy, access, bots, note });
  const showPicker = !personalShared && controls.picker && Boolean(access);
  const sharedNote = personalShared && policy !== "off" ? PERSONAL_VAULT_SHARED_COPY : undefined;
  const displayNote = sharedNote ?? controls.note;
  if (!controls.policies.length && !showPicker && !displayNote) return null;
  return (
    <div data-testid="vault-item-access" className="flex flex-wrap items-center gap-2">
      <span className="text-body-sm text-muted-foreground">{t`Bots`}</span>
      {controls.policies.length ? (
        <ToggleGroup
          aria-label={t`Bots`}
          value={[policy]}
          onValueChange={([next]) => {
            const chosen = Policies.safeParse(next).data;
            if (chosen) onChange(chosen);
          }}
          disabled={disabled}
          spacing={1}
          variant="segmented"
          size="sm"
        >
          {controls.policies.map((option) => (
            <ToggleGroupItem key={option} value={option}>
              {labels[option]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}
      {showPicker && access ? (
        <AgentAccessControl
          bots={bots}
          access={access}
          disabled={disabled}
          withOneBot
          onChange={onAccessChange}
        />
      ) : null}
      {displayNote ? (
        <p
          data-testid={sharedNote ? "vault-personal-shared-note" : undefined}
          className="w-full text-body-sm text-muted-foreground"
        >
          {displayNote}
        </p>
      ) : null}
    </div>
  );
}
