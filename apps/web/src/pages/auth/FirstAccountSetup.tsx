import { Trans, useLingui } from "@lingui/react/macro";
import { MAX_PASSWORD_LENGTH } from "@rakazo/core";
import { Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { SETUP_PASSWORD_LENGTH } from "../../lib/auth/auth-copy";
import { torchlingServiceLinks } from "../../lib/torchling-service-links";

export function SetupInstructions({ error }: { error: ReactNode }) {
  return (
    <>
      {error ?? (
        <div className="space-y-2 text-balance text-body text-foreground">
          <p>
            <Trans>请先在服务器上生成专属开通链接。链接只能用一次，15 分钟内有效。</Trans>
          </p>
          <p>
            <Trans>
              <span className="inline-block">打开链接，填写管理员邮箱，</span>
              <span className="inline-block">设置至少 {SETUP_PASSWORD_LENGTH} 位的密码。</span>
            </Trans>
          </p>
          <p>
            <Trans>开通后，刷新本页即可登录。</Trans>
          </p>
        </div>
      )}
      <a
        className="mt-4 text-body text-tone-jade underline"
        href={torchlingServiceLinks.explore}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Trans>查看帮助中心</Trans>
      </a>
    </>
  );
}

export function FirstAccountFields({
  email,
  password,
  onEmail,
  onPassword,
  onEmailBlur,
  emailTypoHint,
}: {
  email: string;
  password: string;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onEmailBlur: () => void;
  emailTypoHint: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="setup-email">
          <Trans>管理员邮箱</Trans>
        </FieldLabel>
        <Input
          id="setup-email"
          placeholder={t`请输入管理员邮箱`}
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => onEmail(event.target.value)}
          onBlur={onEmailBlur}
        />
        {emailTypoHint}
      </Field>
      <Field>
        <FieldLabel htmlFor="setup-password">
          <Trans>设置密码（至少 {SETUP_PASSWORD_LENGTH} 位）</Trans>
        </FieldLabel>
        <Input
          id="setup-password"
          placeholder={t`请输入密码`}
          type="password"
          autoComplete="new-password"
          required
          minLength={SETUP_PASSWORD_LENGTH}
          maxLength={MAX_PASSWORD_LENGTH}
          value={password}
          onChange={(event) => onPassword(event.target.value)}
        />
      </Field>
    </FieldGroup>
  );
}
