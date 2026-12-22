import { t } from "@lingui/core/macro";
import type { CredentialField } from "@rakazo/core";
import {
  authErrorMessage,
  errorCode,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "@rakazo/core";
import type { SyntheticEvent } from "react";

export const SETUP_PASSWORD_LENGTH = 16;

export function credentialIssueText(field: CredentialField) {
  return field === "email" ? t`请输入正确的邮箱地址。` : t`请输入密码。`;
}

// Keep the browser's validation rules and focus behavior even when its language is English.
export function showCredentialHint({ target }: SyntheticEvent<HTMLFormElement>) {
  if (!(target instanceof HTMLInputElement)) return;
  if (target.type === "email") {
    target.setCustomValidity(credentialIssueText("email"));
  } else if (target.autocomplete.endsWith("password")) {
    const { minLength, maxLength, validity } = target;
    target.setCustomValidity(
      validity.tooShort
        ? t`密码至少需要 ${minLength} 位。`
        : validity.tooLong
          ? t`密码最多可用 ${maxLength} 位。`
          : credentialIssueText("password"),
    );
  }
}

export function clearCredentialHint({ target }: SyntheticEvent<HTMLFormElement>) {
  if (target instanceof HTMLInputElement && target.validity.customError)
    target.setCustomValidity("");
}

// The public forms must never echo a server's untranslated message or provider details.
export function authErrorText(body: unknown, fallback: string, minLength = MIN_PASSWORD_LENGTH) {
  switch (errorCode(body)) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "INVALID_CREDENTIALS":
    case "INVALID_PASSWORD":
      return t`邮箱或密码不正确，请检查后重试。`;
    case "INVALID_EMAIL":
      return credentialIssueText("email");
    case "VALIDATION_ERROR":
      return authErrorMessage(body, {
        email: credentialIssueText("email"),
        password: credentialIssueText("password"),
        fallback,
      });
    case "PASSWORD_TOO_SHORT":
      return t`密码至少需要 ${minLength} 位。`;
    case "PASSWORD_TOO_LONG":
      return t`密码最多可用 ${MAX_PASSWORD_LENGTH} 位。`;
    case "PASSWORD_COMPROMISED":
      return t`这个密码曾经泄露，请换一个密码。`;
    case "PASSWORD_AUTH_DISABLED":
      return t`暂不支持密码登录，请选择其他登录方式。`;
    case "INVALID_TOKEN":
    case "TOKEN_EXPIRED":
      return t`重置密码的链接无效或已过期，请重新申请。`;
    case "INVALID_OTP":
      return t`验证码不正确，请重新输入。`;
    case "OTP_EXPIRED":
    case "TOO_MANY_ATTEMPTS":
      return t`验证码已失效，请返回并重新获取。`;
    case "ACCOUNT_DEACTIVATED":
      return t`账号已停用，请联系管理员。`;
    case "REGISTRATION_CLOSED":
      return t`暂不开放注册，请联系管理员。`;
    case "EMAIL_NOT_ALLOWED":
      return t`这个邮箱不能用于注册，请联系管理员。`;
    case "EMAIL_NOT_AVAILABLE":
      return t`这个邮箱无法使用，请核对邮箱地址。`;
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return t`这个邮箱已注册，请直接登录。`;
    case "EMAIL_NOT_VERIFIED":
    case "EMAIL_VERIFICATION_REQUIRED":
    case "unable_to_link_account":
      return t`请先打开验证邮件，完成邮箱验证。`;
    case "REAUTHENTICATION_REQUIRED":
      return t`请重新登录。`;
    case "SSO_UNAVAILABLE":
      return t`暂时无法通过组织账号登录，请稍后重试。`;
    case "account_not_linked":
      return t`这个邮箱已注册。请用原来的方式登录，再到设置中关联新的登录方式。`;
    case "email_does_not_match":
      return t`请选择邮箱地址相同的账号。`;
    default:
      return fallback;
  }
}
