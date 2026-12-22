import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./password-policy.js";
export const companyInvitationErrors = {
  INVITATION_INVALID: [404, "邀请无效或已撤销，请联系管理员重新邀请。"],
  INVITATION_EXPIRED: [410, "邀请已过期，请联系管理员重新邀请。"],
  INVITATION_USED: [409, "邀请已使用，请直接登录。"],
  INVITATION_EMAIL_MISMATCH: [403, "邮箱与受邀地址不一致，请核对后重试。"],
  ACCOUNT_EXISTS: [409, "邮箱已注册，请直接登录或联系管理员。"],
  INVALID_INPUT: [400, "请填写受邀邮箱和姓名。"],
  INVALID_PASSWORD: [400, `密码长度须为 ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} 位。`],
  PASSWORD_COMPROMISED: [400, "此密码已泄露，请更换密码。"],
  EMAIL_VERIFICATION_REQUIRED: [403, "此企业要求先验证邮箱，请联系管理员。"],
  ORIGIN_DENIED: [403, "请从企业邀请页面提交。"],
} as const;

export function companyInvitationMessage(code: unknown) {
  if (typeof code !== "string" || !Object.hasOwn(companyInvitationErrors, code)) return null;
  return companyInvitationErrors[code as keyof typeof companyInvitationErrors][1];
}
