import { useLingui } from "@lingui/react/macro";
import { displayName } from "@rakazo/core";
import { Button, Field, FieldError, Input, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Camera } from "lucide-react";
import { useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { SettingsGroup, SettingsRow } from "../../../components/settings/SettingsRows";
import { fetchAccountSecurity } from "../../../lib/auth/account-security";
import { authClient } from "../../../lib/auth/auth";
import { sessionChangedUnderPage } from "../../../lib/calls/call-session";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { authErrorText } from "../../../lib/query/user-error";
import { ChangePasswordRow } from "../../settings/AccountSettingsOverlay";
import { MemberAvatar } from "../../settings/MemberAvatar";

export type AccountActions = {
  user: { uid: string; name: string; email: string; image: string | null };
  onSignOut: () => void;
  signingOut: boolean;
};

const avatarTypes = ["image/jpeg", "image/png", "image/webp"];

// Re-encode the center crop without metadata. The auth endpoint limits the entire JSON body to 64 KiB.
async function avatarImage(file: File, invalid: string) {
  if (!avatarTypes.includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error(invalid);
  const image = await createImageBitmap(file).catch(() => {
    throw new Error(invalid);
  });
  try {
    const edge = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(invalid);
    context.drawImage(
      image,
      (image.width - edge) / 2,
      (image.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const url = canvas.toDataURL("image/webp", 0.85);
    if (!url.startsWith("data:image/") || url.length > 63 * 1024) throw new Error(invalid);
    return url;
  } finally {
    image.close();
  }
}

export function AccountPanel({
  user,
  onSignOut,
  signingOut,
  onInvite,
  singleSignOut,
}: AccountActions & { onInvite?: () => void; singleSignOut?: boolean }) {
  const { t } = useLingui();
  const { refetch } = authClient.useSession();
  const queries = useSpaceQueries();
  const fileInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const name = displayName(user.name, "");
  const nextName = displayName(draft, "");
  const security = useQuery({
    queryKey: ["torchling", "account-security", user.uid],
    queryFn: fetchAccountSecurity,
    retry: false,
    gcTime: 0,
  });
  const save = useSave({
    save: async (change: { name: string } | { file: File }) => {
      const profile =
        "file" in change
          ? {
              image: await avatarImage(change.file, t`请选择不超过 10 MB 的 JPG、PNG 或 WebP 图片`),
            }
          : change;
      if (sessionChangedUnderPage()) throw new Error(t`登录状态已变更，请刷新页面`);
      const result = await authClient.updateUser(profile);
      if (result.error) throw new Error(authErrorText(result.error, t`无法保存个人资料`));
      await refetch();
    },
    stale: [["torchling", "directory", user.uid], queries.me.key()],
    failed: t`无法保存个人资料`,
    onSaved: (_, change) => {
      if ("name" in change) setDraft(null);
      toast.success(t`个人资料已更新`);
    },
  });
  const busy = save.pending || signingOut;
  return (
    <div className="space-y-8">
      <SettingsGroup
        title={t`个人资料`}
        action={
          onInvite && (
            <Button variant="text" disabled={busy} onClick={onInvite}>{t`邀请成员`}</Button>
          )
        }
      >
        <SettingsRow
          label={
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="relative flex shrink-0 rounded-full focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label={t`更换头像`}
                title={t`更换头像`}
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <MemberAvatar name={name || user.email} image={user.image} />
                <Camera
                  aria-hidden
                  className="absolute -end-1 -bottom-1 size-4 rounded-full bg-background p-0.5"
                />
              </button>
              <input
                hidden
                type="file"
                accept={avatarTypes.join(",")}
                ref={fileInput}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) save.run({ file });
                }}
              />
              <form
                className="min-w-0 flex-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (nextName && nextName !== name) save.run({ name: nextName });
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || draft === null) return;
                  event.stopPropagation();
                  if (!busy && !event.nativeEvent.isComposing && event.keyCode !== 229)
                    setDraft(null);
                }}
              >
                <Field>
                  <Input
                    aria-label={t`账户名称`}
                    autoComplete="name"
                    placeholder={t`账户名称`}
                    maxLength={80}
                    value={draft ?? name}
                    disabled={busy}
                    onChange={(e) => setDraft(e.target.value === name ? null : e.target.value)}
                  />
                  {draft !== null && !nextName ? (
                    <FieldError>{t`请输入有效名称`}</FieldError>
                  ) : null}
                </Field>
                <p className="mt-1 truncate text-body-sm text-muted-foreground">{user.email}</p>
                {draft !== null ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      type="submit"
                      disabled={busy || !nextName || nextName === name}
                    >{t`保存`}</Button>
                    <Button
                      size="sm"
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setDraft(null)}
                    >{t`取消`}</Button>
                  </div>
                ) : null}
              </form>
            </div>
          }
          control={
            !singleSignOut && (
              <Button variant="text" disabled={busy} onClick={onSignOut}>{t`退出登录`}</Button>
            )
          }
        />
      </SettingsGroup>
      <SettingsGroup title={t`安全`}>
        {security.isError ? (
          <Notice tone="error">
            {t`无法读取密码设置`}
            <Button
              size="sm"
              variant="text"
              onClick={() => void security.refetch()}
            >{t`重试`}</Button>
          </Notice>
        ) : security.data?.hasPassword && security.data.passwordChangeEnabled !== false ? (
          <ChangePasswordRow email={user.email} />
        ) : (
          <SettingsRow
            label={t`密码`}
            description={security.isPending ? t`正在读取…` : t`当前账户无法修改密码`}
          />
        )}
      </SettingsGroup>
    </div>
  );
}
