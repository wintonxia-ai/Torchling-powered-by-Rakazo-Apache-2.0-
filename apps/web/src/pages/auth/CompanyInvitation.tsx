import { companyInvitationMessage, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@rakazo/core";
import { Button, Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { Notice } from "../../components/Notice";
import { PageLoading } from "../../components/PageLoading";
import { authClient } from "../../lib/auth/auth";
import { signedInHome } from "../../lib/auth/sign-in-next";
import { clearSpaceSelection } from "../../lib/query/rpc";
import { AuthFrame, submitClass } from "./Auth";
import { useAuthAction } from "./use-auth-action";

type Preview = { organizationName: string; maskedEmail: string };
type State = Preview | "loading" | "login" | { error: string };

async function preview(id: string, signal: AbortSignal): Promise<State> {
  if (!/^[a-z0-9_-]{1,200}$/i.test(id)) return "login";
  const response = await fetch(`/api/auth/invitation/${id}`, { signal, cache: "no-store" });
  // Older and standalone deployments handle invitations after sign-in.
  if (
    response.status === 404 &&
    !response.headers.get("content-type")?.includes("application/json")
  )
    return "login";
  const body = await response.json();
  if (
    response.ok &&
    body?.valid === true &&
    typeof body.organizationName === "string" &&
    typeof body.maskedEmail === "string"
  )
    return body;
  const error = companyInvitationMessage(body?.code);
  if (!error && response.status === 404) return "login";
  return { error: error ?? "暂时无法查看邀请，请刷新页面重试。" };
}

export function CompanyInvitationPage() {
  const { invitationId = "" } = useParams();
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState("");
  const { run, pending } = useAuthAction();
  const login = `/sign-in?next=${encodeURIComponent(`/join/${invitationId}`)}`;
  useEffect(() => {
    const controller = new AbortController();
    preview(invitationId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setState(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ error: "暂时无法查看邀请，请刷新页面重试。" });
      });
    return () => controller.abort();
  }, [invitationId]);

  if (state === "loading") return <PageLoading />;
  if (state === "login") return <Navigate to={login} replace />;
  if ("error" in state)
    return (
      <AuthFrame title={state.error} onSubmit={(event) => event.preventDefault()}>
        <Link to="/sign-in">直接登录</Link>
      </AuthFrame>
    );

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const email = String(data.get("email")).trim().toLowerCase();
    const name = String(data.get("name")).trim();
    const password = String(data.get("password"));
    if (!name) {
      setError("请填写姓名。");
      return;
    }
    run(async () => {
      setError("");
      let created = false;
      try {
        const response = await fetch("/api/auth/invitation/accept-signup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ invitationId, email, name, password }),
        });
        const body = await response.json();
        if (!response.ok || body?.ok !== true) {
          setError(companyInvitationMessage(body?.code) ?? "暂时无法加入，请稍后重试。");
          return;
        }
        created = true;
        const result = await authClient.signIn.email({ email, password });
        if (!result.error) {
          clearSpaceSelection();
          // Start with a fresh session, without revisiting the consumed invitation.
          window.location.replace(signedInHome);
          return;
        }
      } catch {
        if (!created) {
          setError("网络连接中断，请重试或直接登录。");
          return;
        }
      }
      setState({ error: "已加入企业，请使用刚设置的密码登录。" });
    });
  }
  return (
    <AuthFrame title={`加入${state.organizationName}`} onSubmit={submit}>
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="invited-email">
            受邀邮箱 <span className="break-all text-muted-foreground">{state.maskedEmail}</span>
          </FieldLabel>
          <Input
            id="invited-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            maxLength={254}
            placeholder="请输入完整的受邀邮箱"
            size="xl"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="invited-name">姓名</FieldLabel>
          <Input
            id="invited-name"
            name="name"
            required
            autoComplete="name"
            maxLength={100}
            size="xl"
            onInvalid={(event) => event.currentTarget.setCustomValidity("请填写姓名。")}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="invited-password">设置密码</FieldLabel>
          <Input
            id="invited-password"
            name="password"
            required
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={MAX_PASSWORD_LENGTH}
            placeholder={`${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} 位`}
            size="xl"
          />
        </Field>
      </FieldGroup>
      {error ? (
        <Notice tone="error" className="mt-3 w-full">
          {error}
        </Notice>
      ) : null}
      <Button type="submit" disabled={pending} size="xl" className={submitClass}>
        {pending ? "正在加入…" : "确认加入"}
      </Button>
      <p className="mt-4 text-muted-foreground">
        已有账号？
        <Link className="text-foreground underline" to={login}>
          直接登录
        </Link>
      </p>
    </AuthFrame>
  );
}
