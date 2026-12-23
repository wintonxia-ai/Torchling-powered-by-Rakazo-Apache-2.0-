import { useLingui } from "@lingui/react/macro";
import { displayName } from "@rakazo/core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  toast,
} from "@rakazo/ui-web";
import { lazy, Suspense, useState } from "react";
import { authClient } from "../../../lib/auth/auth";
import { useSignOut } from "../../../lib/auth/sign-out";
import { torchlingServiceLinks } from "../../../lib/torchling-service-links";
import { useEnterpriseAdmin } from "../../../shell-v3/enterprise-access";
import type { SettingsPage } from "../../../shell-v3/settings-registry";
import { MemberAvatar } from "../../settings/MemberAvatar";

const SettingsDialog = lazy(() => import("./SettingsDialog"));
export function AccountMenu({
  uid,
  name,
  linked,
  onDismiss,
}: {
  uid: string;
  name: string;
  linked?: SettingsPage | null;
  onDismiss?: () => void;
}) {
  const { t } = useLingui();
  const admin = useEnterpriseAdmin(uid);
  const [selected, setDialog] = useState<SettingsPage | "members" | null>(null);
  const dialog = linked ?? selected;
  const { data } = authClient.useSession();
  const { logOut, signingOut } = useSignOut("/sign-in", toast.error);
  const user = data?.user.id === uid ? data.user : null;
  const label = displayName(name, displayName(user?.name, t`我的账户`));
  const image = user?.image ?? null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t`账户菜单，${label}`}
          title={label}
          className="mt-auto flex w-full shrink-0 items-center justify-center rounded-lg py-1.5 text-label text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-accent"
        >
          <MemberAvatar name={label} image={image} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="right"
          align="end"
          sideOffset={10}
          className="w-60 rounded-2xl p-2 [&_[role=menuitem]]:px-2.5 [&_[role=menuitem]]:py-2"
        >
          <div className="flex items-center gap-3 rounded-xl bg-tone-jade/10 px-3 py-2.5 text-body-sm">
            <MemberAvatar name={label} image={image} />
            <span className="truncate">{label}</span>
          </div>
          <DropdownMenuSeparator />

          <DropdownMenuItem onClick={() => setDialog("general")}>{t`设置`}</DropdownMenuItem>
          <DropdownMenuItem
            render={
              <a href={torchlingServiceLinks.explore} target="_blank" rel="noopener noreferrer" />
            }
          >
            {t`文档`}
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <a
                href={torchlingServiceLinks.enterprise}
                target="_blank"
                rel="noopener noreferrer"
              />
            }
          >
            {t`企业官网`}
          </DropdownMenuItem>
          {admin && user && (
            <DropdownMenuItem
              title={t`邀请成员或前往成员管理`}
              onClick={() => setDialog("members")}
            >{t`邀请成员`}</DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={signingOut} onClick={logOut}>{t`退出登录`}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && user ? (
        <Suspense fallback={<span role="status" className="sr-only">{t`正在打开设置…`}</span>}>
          <SettingsDialog
            key={uid + dialog}
            singleSignOut={Boolean(onDismiss)}
            initialPage={dialog}
            user={{ uid, name: user.name, email: user.email, image }}
            onClose={() => {
              setDialog(null);
              if (linked) onDismiss?.();
            }}
            onSignOut={logOut}
            signingOut={signingOut}
          />
        </Suspense>
      ) : null}
    </>
  );
}
