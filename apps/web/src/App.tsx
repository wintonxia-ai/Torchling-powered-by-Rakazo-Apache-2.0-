import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { LinkFavicons } from "@rakazo/chat-ui/web";
import { LinkFaviconsContext, RemoteImagesContext } from "@rakazo/chat-ui/web";
import {
  BOT_MCP_CONSENT_PATH,
  COMPUTER_SIGN_IN_CALLBACK_PATH,
  mobileMcpOAuthReturnUrl,
  PAGE_WEB_APP_SPACE_PARAM,
} from "@rakazo/contracts";
import { analyticsScreen } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { LoadingState } from "./components/ai/primitives";
import { SubscriptionGate } from "./components/billing/SubscriptionGate";
import { AiDataConsentPrompt } from "./components/call/AiDataConsentPrompt";
import { CallLayout } from "./components/call/CallLayout";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { MarkdownLinkPrompt } from "./components/messages/markdown-link-prompt";
import { PageLoading } from "./components/PageLoading";
import { authClient } from "./lib/auth/auth";
import { hasSignedInBefore, rememberSignedIn } from "./lib/auth/returning-user";
import {
  holdAnonymousGate,
  holdUnreachableGate,
  sessionGate,
  sessionRetryDelayMs,
  showSessionUnavailable,
} from "./lib/auth/session-gate";
import {
  CONVERSATION_ASKS_PREFIX,
  MCP_OAUTH_CALLBACK_PATH,
  newAccountDestination,
  PAGE_APP_SPACE_ID,
  SLACK_INSTALL_CALLBACK_PATH,
  signedInHome,
  signInNext,
  torchlingV3,
} from "./lib/auth/sign-in-next";
import { syncLogOutFailure } from "./lib/auth/sign-out";
import { releaseSsoAutoStart } from "./lib/auth/sso-auto-start";
import { completeSsoCallback, SSO_CALLBACK_PATH } from "./lib/auth/sso-flow";
import { syncWebLogoAvatarIdentity } from "./lib/bots/logo-avatar-activity";
import { SIGNED_IN_USER_KEY, syncCallIdentity } from "./lib/calls/call-session";
import { analyticsSurface, desktopBridge } from "./lib/platform/desktop";
import { identifyMonitoringUser } from "./lib/platform/monitoring";
import { markAfterPaint, markOnce } from "./lib/platform/performance";
import { lazyComponent } from "./lib/platform/preload-recovery";
import { remoteImagesPreference } from "./lib/preferences/remote-images-preference";
import { QueryUserProvider, setQueryUser } from "./lib/query/query";
import { recheckSessionOnUnauthorized, rpc } from "./lib/query/rpc";
import { useEventListener } from "./lib/use-event-listener";
import { IntegrationCallbackPage } from "./pages/integrations/IntegrationCallback";
import { IntegrationSetupPage } from "./pages/integrations/IntegrationSetup";
import { McpOAuthCallbackPage } from "./pages/integrations/McpOAuthCallback";
import { SlackInstallCallbackPage } from "./pages/integrations/SlackInstallCallback";
import { SharedPagePage } from "./pages/SharedPage";
import { TorchlingHomePage } from "./pages/TorchlingHomePage";
import { isStandalone } from "./pwa/standalone";
import { CustomerPortal } from "./shell-v3/CustomerPortal";
import {
  guardWorkspaceRequests,
  navigationAccess,
  reportNavigationStatus,
  useNavigationAccess,
} from "./shell-v3/navigation-cache";
import { legacyWorkspaceTarget, retiredSpaceTarget } from "./shell-v3/registry";
import { isCustomerPath, isWorkbenchPath } from "./shell-v3/runtime";
import { sectionLoaders } from "./shell-v3/section-loaders";

const ShellPage = lazyComponent(sectionLoaders.workbench);

import { localWorkbenchEnabled, roleWorkbenchPath } from "./pages/role-workbench/entry";
import { ComputerSignInCallbackPage } from "./pages/settings/ComputerSignInCallback";
import { AppRailLayout } from "./pages/shell/app-rail";

const PageAppPage = lazyComponent(() =>
  import("./pages/PageAppPage").then((module) => module.default),
);
const ConversationAsksPage = lazyComponent(() =>
  import("./pages/ConversationAsksPage").then((module) => module.default),
);
const PageReviewHost = lazyComponent(() =>
  import("./components/pages/PageReviewHost").then((module) => module.default),
);
const AuthPage = lazyComponent(() => import("./pages/auth/Auth").then((module) => module.AuthPage));
const McpConsentPage = lazyComponent(() =>
  import("./pages/auth/McpConsent").then((module) => module.default),
);
const PasswordResetPage = lazyComponent(() =>
  import("./pages/auth/Auth").then((module) => module.PasswordResetPage),
);
const OnboardingPage = lazyComponent(() =>
  import("./pages/onboarding/Onboarding").then((module) => module.OnboardingPage),
);
const NotFoundPage = lazyComponent(() =>
  import("./pages/NotFound").then((module) => module.NotFoundPage),
);
const ArtifactsPage = lazyComponent(() =>
  import("./pages/space/Artifacts").then((module) => module.ArtifactsPage),
);
const BoardPage = lazyComponent(() =>
  import("./pages/space/Board").then((module) => module.BoardPage),
);
const AdminDefaultsPage = lazyComponent(() =>
  import("./pages/auth/AdminDefaultsPage").then((module) => module.AdminDefaultsPage),
);
const TorchlingHome = lazyComponent(() =>
  import("./pages/torchling/Home").then((m) => m.TorchlingHome),
);
const TorchlingAppShell = lazyComponent(() =>
  import("./shell-v3/TorchlingAppShell").then((m) => m.TorchlingAppShell),
);
const AdminPage = lazyComponent(() =>
  import("./pages/auth/AdminPage").then((module) => module.AdminPage),
);
const AdminPluginsPage = lazyComponent(() =>
  import("./pages/plugins/AdminPluginsPage").then((module) => module.AdminPluginsPage),
);
const DebugWindow = lazyComponent(() =>
  import("./pages/settings/DebugWindow").then((m) => m.DebugWindow),
);
const CompanySpaceEntry = lazyComponent(() =>
  import("./pages/auth/CompanySpaceEntry").then((module) => module.CompanySpaceEntry),
);
const CompanyWorkspacesPage = lazyComponent(() =>
  import("./pages/auth/CompanyWorkspacesPage").then((module) => module.CompanyWorkspacesPage),
);
const AppointmentsPage = lazyComponent(() =>
  import("./pages/auth/AppointmentsPage").then((module) => module.AppointmentsPage),
);
const ProjectDecisionPage = lazyComponent(() =>
  import("./pages/auth/ProjectDecisionPage").then((module) => module.ProjectDecisionPage),
);
const AdminAccessPage = lazyComponent(() =>
  import("./pages/auth/AdminAccessPage").then((module) => module.AdminAccessPage),
);
const NavLinkPage = lazyComponent(() =>
  import("./pages/NavLinkPage").then((module) => module.NavLinkPage),
);
const RedeemPage = lazyComponent(() =>
  import("./pages/auth/Redeem").then((module) => module.RedeemPage),
);
const InvitePage = lazyComponent(() =>
  import("./pages/auth/Invite").then((module) => module.InvitePage),
);
const CompanyInvitationPage = lazyComponent(() =>
  import("./pages/auth/CompanyInvitation").then((module) => module.CompanyInvitationPage),
);
const JoinOrganizationPage = lazyComponent(() =>
  import("./pages/auth/JoinOrganization").then((module) => module.JoinOrganizationPage),
);

function SsoCallbackPage() {
  useEffect(() => {
    completeSsoCallback();
  }, []);
  return null;
}

// Link icons come from our API, which fetches and caches them; the browser never asks the site.
const linkFavicons: LinkFavicons = {
  load: (origin) => rpc.links.favicon({ origin }),
};

/** A page app's own address, whichever of its sign-in steps is showing. */
function pageAppPath(pathname: string): string {
  return pathname.replace(/\/email$/, "");
}

/** Where sign-in returns a page app: its own address, with the Space it is pinned to. */
function pageAppNext(pathname: string, search: string): string {
  const pinned = new URLSearchParams(search).get(PAGE_WEB_APP_SPACE_PARAM);
  // Only a Space id sign-in will hand back, so the redirect never loops on a malformed one.
  const space = pinned && PAGE_APP_SPACE_ID.test(pinned) ? pinned : null;
  return `${pageAppPath(pathname)}${space ? `?${PAGE_WEB_APP_SPACE_PARAM}=${space}` : ""}`;
}

/** The page app's own address with itself as where sign-in returns, keeping its Space. */
function pageAppSignIn(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.set("next", pageAppNext(pathname, search));
  return `${pathname}?${params}`;
}

export function App() {
  const { pathname, search, hash } = useLocation();
  const loadRemoteImages = remoteImagesPreference.use();
  const retired = retiredSpaceTarget(pathname);
  if (retired) return <Navigate replace to={retired} />;
  const target = torchlingV3 && legacyWorkspaceTarget(pathname, new URLSearchParams(search));
  if (target) return <Navigate replace to={{ pathname: target, search, hash }} />;
  if (isCustomerPath(pathname)) return <CustomerPortal />;
  if (pathname === "/" && window.location.pathname === "/" && !desktopBridge() && !isStandalone())
    return <TorchlingHomePage />;
  return (
    <RemoteImagesContext.Provider value={loadRemoteImages}>
      <LinkFaviconsContext.Provider value={linkFavicons}>
        <ErrorBoundary fallback={<AppFailed />}>
          {window.location.pathname === SSO_CALLBACK_PATH ? (
            <SsoCallbackPage />
          ) : window.location.pathname === "/integrations/callback" ? (
            <IntegrationCallbackPage />
          ) : (
            <>
              <style href="navigation-reset" precedence="high">
                {"body[data-navigation-reset] { opacity: 0; pointer-events: none }"}
              </style>
              <SessionApp />
            </>
          )}
        </ErrorBoundary>
      </LinkFaviconsContext.Provider>
    </RemoteImagesContext.Provider>
  );
}

function SessionApp() {
  const [searchParams] = useSearchParams();
  const next = signInNext(searchParams.get("next"));
  const session = authClient.useSession();
  const { pathname, search } = useLocation();
  const screen = analyticsScreen(pathname);
  const analyticsUserId = session.data?.user.id;
  const sessionCreatedAt = session.data?.session?.createdAt;
  const lastScreen = useRef<string | undefined>(undefined);
  useEffect(() => {
    // A pending session is not a sign-out; startup already tagged the signed-in user.
    if (session.isPending) return;
    void identifyMonitoringUser(Boolean(analyticsUserId));
  }, [analyticsUserId, session.isPending]);
  useEffect(() => {
    if (!analyticsUserId) {
      lastScreen.current = undefined;
      return;
    }
    if (!screen) return;
    const key = `${analyticsUserId}:${screen}`;
    if (lastScreen.current === key) return;
    lastScreen.current = key;
    void Promise.resolve()
      .then(() => rpc.analytics.screen({ screen, surface: analyticsSurface() }))
      .catch(() => undefined);
  }, [analyticsUserId, screen]);
  const gate = sessionGate(session);
  useLayoutEffect(() => {
    if (gate !== "authenticated" && gate !== "anonymous") return;
    syncWebLogoAvatarIdentity(analyticsUserId ?? null);
    syncCallIdentity(analyticsUserId ?? null);
    syncLogOutFailure(gate === "authenticated");
    if (gate === "authenticated") {
      rememberSignedIn();
      if (sessionCreatedAt) releaseSsoAutoStart(new Date(sessionCreatedAt));
    }
  }, [gate, analyticsUserId, sessionCreatedAt]);
  const access = useNavigationAccess();
  const org = session.data?.session?.activeOrganizationId ?? null;
  const created = sessionCreatedAt ? new Date(sessionCreatedAt).getTime() : undefined;
  const principal = JSON.stringify([analyticsUserId, org, created]);
  const [bound, bind] = useState<string>();
  useLayoutEffect(() => {
    if (gate !== "authenticated" && gate !== "anonymous") return;
    setQueryUser(analyticsUserId ?? null, org, created);
    bind(principal);
  }, [gate, analyticsUserId, org, created, principal]);
  useLayoutEffect(() => {
    if (access === navigationAccess()) document.body.removeAttribute("data-navigation-reset");
    return () => document.body.removeAttribute("data-navigation-reset");
  }, [access]);
  useLayoutEffect(() => {
    if (torchlingV3 && gate === "authenticated")
      return guardWorkspaceRequests((status, epoch) => recheckSessionOnUnauthorized(status, epoch));
  }, [gate]);
  useEventListener(window, "storage", (event) => {
    if (access.uid && event.key === SIGNED_IN_USER_KEY && event.newValue !== access.uid)
      reportNavigationStatus(401, access.sessionEpoch);
  });
  const [holdingUnreachable, setHoldingUnreachable] = useState(false);
  const nextHolding = holdUnreachableGate(gate, holdingUnreachable);
  if (nextHolding !== holdingUnreachable) setHoldingUnreachable(nextHolding);
  const [holdingAnonymous, setHoldingAnonymous] = useState(false);
  const nextHoldingAnonymous = holdAnonymousGate(gate, holdingAnonymous);
  if (nextHoldingAnonymous !== holdingAnonymous) setHoldingAnonymous(nextHoldingAnonymous);

  useLayoutEffect(() => {
    if (session.isPending) return;
    markOnce("rk:renderer:session-committed");
    markAfterPaint("rk:renderer:session-painted");
  }, [session.isPending]);

  if (showSessionUnavailable(gate, nextHolding)) {
    return <SessionUnavailable refetch={session.refetch} />;
  }
  const loadingScreen = pathname.startsWith("/sign-in")
    ? "login"
    : isWorkbenchPath(pathname)
      ? "workbench"
      : undefined;
  if (gate === "loading" && !nextHoldingAnonymous) {
    return <PageLoading screen={loadingScreen} data-rakazo-app-state="session-pending" />;
  }

  const user = session.data?.user;
  if (user && bound !== principal) return <PageLoading screen={loadingScreen} />;
  if (user && access.blocked) {
    return (
      <div className="grid h-full place-content-center gap-4 text-center" role="alert">
        <p>{access.blocked === 401 ? "登录状态已变化" : "访问权限已变化"}</p>
        <Button onClick={() => window.location.assign("/w/messages")}>重新进入</Button>
      </div>
    );
  }
  return (
    <QueryUserProvider key={access.sessionEpoch} value={user?.id ?? null}>
      <AiDataConsentPrompt key={user?.id ?? "anonymous"} />
      <MarkdownLinkPrompt>
        <div className="h-full" data-rakazo-app-state="ready">
          <Suspense fallback={<PageLoading screen={loadingScreen} />}>
            <Routes>
              {localWorkbenchEnabled() && (
                <Route
                  path={roleWorkbenchPath}
                  element={<Navigate replace to="/app?role-workbench" />}
                />
              )}
              <Route
                path="/"
                element={
                  <Navigate
                    to={
                      user
                        ? signedInHome
                        : torchlingV3 || hasSignedInBefore()
                          ? "/sign-in"
                          : "/sign-up"
                    }
                    replace
                  />
                }
              />
              {["/sign-in", "/sign-in/email"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user ? (
                      <Navigate to={next ?? signedInHome} replace />
                    ) : (
                      <AuthPage key={path} mode="in" />
                    )
                  }
                />
              ))}
              {["/sign-up", "/sign-up/email"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user ? (
                      <Navigate to={newAccountDestination(next)} replace />
                    ) : (
                      <AuthPage key={path} mode="up" />
                    )
                  }
                />
              ))}
              <Route
                path="/forgot-password"
                element={
                  user ? (
                    <Navigate to={next ?? signedInHome} replace />
                  ) : (
                    <AuthPage key="forgot" mode="forgot" />
                  )
                }
              />
              <Route path="/reset-password" element={<PasswordResetPage />} />
              <Route path="/p/:slugToken" element={<SharedPagePage />} />
              {["/page/:pageId", "/page/:pageId/email"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user ? (
                      pathname.endsWith("/email") ? (
                        <Navigate to={`${pageAppPath(pathname)}${search}`} replace />
                      ) : (
                        <PageAppPage />
                      )
                    ) : !signInNext(pageAppNext(pathname, search)) ? (
                      // An address sign-in cannot return to is signed in to the ordinary way.
                      <Navigate to="/sign-in" replace />
                    ) : next === pageAppNext(pathname, search) ? (
                      // Signed out, sign-in happens right here: an installed page app's window
                      // keeps only its own page in scope, and the sign-in page is outside it.
                      <AuthPage key="page-app" mode="in" at={pageAppPath(pathname)} />
                    ) : (
                      <Navigate to={pageAppSignIn(pathname, search)} replace />
                    )
                  }
                />
              ))}
              <Route
                path="/review/:pageId?"
                element={
                  user ? (
                    <PageReviewHost />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              <Route
                path={BOT_MCP_CONSENT_PATH}
                element={
                  user ? (
                    <McpConsentPage email={user.email} />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={MCP_OAUTH_CALLBACK_PATH}
                element={
                  // A sign-in the mobile app started goes back to the app, signed in here or not.
                  user || mobileMcpOAuthReturnUrl(new URLSearchParams(search)) ? (
                    <McpOAuthCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={COMPUTER_SIGN_IN_CALLBACK_PATH}
                element={
                  user ? (
                    <ComputerSignInCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={SLACK_INSTALL_CALLBACK_PATH}
                element={
                  user ? (
                    <SlackInstallCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path="/integrations/setup"
                element={
                  user ? (
                    <IntegrationSetupPage />
                  ) : (
                    <Navigate to="/sign-in?next=/integrations/setup" replace />
                  )
                }
              />
              {!torchlingV3 && (
                <Route
                  path="/admin"
                  element={user ? <AdminPage /> : <Navigate to="/sign-in?next=/admin" replace />}
                />
              )}
              {!torchlingV3 && (
                <Route
                  path="/admin/plugins"
                  element={
                    user ? (
                      <AdminPluginsPage />
                    ) : (
                      <Navigate to="/sign-in?next=/admin/plugins" replace />
                    )
                  }
                />
              )}
              <Route
                path="/join/:invitationId"
                element={user ? <JoinOrganizationPage /> : <CompanyInvitationPage key={pathname} />}
              />
              <Route
                path="/invite/:token"
                element={
                  user ? (
                    <InvitePage />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              <Route
                path="/redeem/:code?"
                element={
                  user ? (
                    <RedeemPage key={pathname} />
                  ) : (
                    <Navigate
                      to={`${hasSignedInBefore() ? "/sign-in" : "/sign-up"}?next=${encodeURIComponent(pathname)}`}
                      replace
                    />
                  )
                }
              />
              {!torchlingV3 && (
                <Route
                  path="/admin/defaults"
                  element={
                    user ? (
                      <AdminDefaultsPage />
                    ) : (
                      <Navigate to="/sign-in?next=/admin/defaults" replace />
                    )
                  }
                />
              )}
              {!torchlingV3 && import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && (
                <Route
                  path="/governance/project-trace"
                  element={
                    user ? (
                      <ProjectDecisionPage key={user.id} />
                    ) : (
                      <Navigate to="/sign-in?next=/governance/project-trace" replace />
                    )
                  }
                />
              )}
              {!torchlingV3 && import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && (
                <Route
                  path="/governance/appointments"
                  element={
                    user ? (
                      <AppointmentsPage key={user.id} />
                    ) : (
                      <Navigate to="/sign-in?next=/governance/appointments" replace />
                    )
                  }
                />
              )}
              {!torchlingV3 && import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && (
                <Route
                  path="/governance/workspaces"
                  element={
                    user ? (
                      <CompanyWorkspacesPage key={user.id} />
                    ) : (
                      <Navigate to="/sign-in?next=/governance/workspaces" replace />
                    )
                  }
                />
              )}
              {!torchlingV3 && (
                <Route
                  path="/admin/access"
                  element={
                    user ? (
                      <AdminAccessPage />
                    ) : (
                      <Navigate to="/sign-in?next=/admin/access" replace />
                    )
                  }
                />
              )}
              <Route
                element={
                  user ? (
                    <SubscriptionGate fallback={<PageLoading screen={loadingScreen} />}>
                      <Outlet />
                    </SubscriptionGate>
                  ) : (
                    <Navigate
                      to={
                        pathname === "/app" && searchParams.has("plans")
                          ? `${hasSignedInBefore() ? "/sign-in" : "/sign-up"}?next=${encodeURIComponent(pathname + search)}`
                          : `/sign-in?next=${encodeURIComponent(
                              // A team-chat conversation's page keeps the Space it is in.
                              pathname.startsWith(CONVERSATION_ASKS_PREFIX) ||
                                (torchlingV3 && pathname.startsWith("/w/"))
                                ? pathname + search
                                : pathname,
                            )}`
                      }
                      replace
                    />
                  )
                }
              >
                {torchlingV3 && !user && <Route path="/w/*" element={null} />}
                {torchlingV3 && user ? (
                  <Route element={<TorchlingAppShell key={user.id} uid={user.id} />}>
                    {[
                      "/w",
                      "/w/workbench/:botId?",
                      "/w/workbench/:botId/chats/:threadId",
                      "/w/workbench/g/:groupId",
                      "/w/workbench/supervision/:assignmentId",
                      "/w/live-meetings/:meetingId",
                      "/w/:section/*",
                      "/torchling/*",
                      "/admin/*",
                      "/governance/*",
                      "/app",
                      "/app/:botId",
                      "/app/:botId/chats/:threadId",
                      "/app/g/:groupId",
                      "/app/project/:projectId",
                      "/app/public/:publicId",
                      "/app/artifacts/:artifactId?",
                      "/app/board",
                    ].map((path) => (
                      <Route key={path} path={path} element={<TorchlingHome />} />
                    ))}
                    <Route element={<CallLayout />}>
                      <Route path="/app/x/:linkId" element={<NavLinkPage />} />
                      <Route path="/app/c/:conversationId" element={<ConversationAsksPage />} />
                    </Route>
                  </Route>
                ) : (
                  <Route
                    element={
                      import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" &&
                      searchParams.get("settings") === "bot-debug" &&
                      searchParams.get("debugWindow") === "1" ? (
                        <DebugWindow key={user?.id} />
                      ) : (
                        <AppRailLayout />
                      )
                    }
                  >
                    <Route
                      path="/app"
                      element={
                        import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" ? (
                          <CompanySpaceEntry key={user?.id} />
                        ) : (
                          <ShellPage />
                        )
                      }
                    />
                    {import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" && (
                      <>
                        <Route
                          path="/app/project/:projectId"
                          element={<CompanySpaceEntry key={user?.id} />}
                        />
                        <Route
                          path="/app/public/:publicId"
                          element={<CompanySpaceEntry key={user?.id} />}
                        />
                      </>
                    )}
                    <Route path="/app/g/:groupId" element={<ShellPage />} />
                    <Route path="/app/:botId" element={<ShellPage />} />
                    <Route path="/app/:botId/chats/:threadId" element={<ShellPage />} />
                    <Route element={<CallLayout />}>
                      <Route path="/app/board" element={<BoardPage />} />
                    </Route>
                  </Route>
                )}
                <Route element={<CallLayout />}>
                  <Route path="/onboarding/:step?" element={<OnboardingPage />} />
                  {!torchlingV3 && (
                    <>
                      <Route path="/app/artifacts" element={<ArtifactsPage />} />
                      <Route path="/app/artifacts/:artifactId" element={<ArtifactsPage />} />
                      <Route path="/app/x/:linkId" element={<NavLinkPage />} />
                      <Route path="/app/c/:conversationId" element={<ConversationAsksPage />} />
                    </>
                  )}
                </Route>
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </div>
      </MarkdownLinkPrompt>
    </QueryUserProvider>
  );
}

/**
 * A session lookup that never reached the server is not a sign-out, so the app
 * waits and retries here instead of routing to sign-in and stranding a signed-in
 * user. Better Auth only polls once a session exists, so the retry lives here.
 */
function SessionUnavailable({ refetch }: { refetch: () => Promise<void> }) {
  const { t } = useLingui();
  // Each retry is a new object, so a lookup that answers after Retry now cannot advance it.
  const [retry, setRetry] = useState({ attempt: 0, delay: sessionRetryDelayMs(0) });
  useTimeout(
    () => {
      const started = retry;
      void refetch().finally(() =>
        setRetry((current) =>
          current === started
            ? { attempt: started.attempt + 1, delay: sessionRetryDelayMs(started.attempt + 1) }
            : current,
        ),
      );
    },
    retry.delay,
    retry,
  );

  return (
    <div className="grid h-full place-items-center bg-background px-6 text-center">
      <div className="flex flex-col items-center">
        <LoadingState label={t`正在重新连接…`} />
        <p className="mt-3 text-body text-muted-foreground/80">
          <Trans>暂时无法连接服务器，请检查网络。</Trans>
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={() => setRetry({ attempt: 0, delay: 0 })}>
            <Trans>立即重试</Trans>
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Last resort for a render failure no inner boundary caught: offer a reload instead of a blank page. */
function AppFailed() {
  return (
    <div
      className="grid h-full place-items-center bg-background px-6 text-center"
      data-rakazo-app-state="failed"
    >
      <div className="flex flex-col items-center">
        <p className="text-body text-muted-foreground/80">
          <Trans>页面加载失败，请刷新后重试。</Trans>
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={() => window.location.reload()}>
            <Trans>刷新</Trans>
          </Button>
        </div>
      </div>
    </div>
  );
}
