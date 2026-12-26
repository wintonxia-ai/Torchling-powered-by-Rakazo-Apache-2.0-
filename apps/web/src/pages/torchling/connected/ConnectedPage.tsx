import { Button, buttonVariants, OptionSelect, SectionHeading } from "@rakazo/ui-web";
import type { UseQueryResult } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { refreshActive } from "../../../lib/query/refresh-active";
import { CalendarSection } from "./CalendarSection";
import type { WorkspaceDirectory } from "./data";
import {
  ConnectedAccessError,
  scheduleSpaces,
  useConnectedAccounts,
  useConnectedSignals,
  useWorkspaceDirectory,
} from "./data";
import { MailSection } from "./MailSection";
import type { ConnectedSection, SectionAccount } from "./model";
import { stateNote } from "./model";
import { ReadUnavailable } from "./ReadUnavailable";
import { workScheduleKey } from "./wave5/schedule-work-api";

/** The existing application center, where an account is connected, reconnected or revoked. */
const connectEntry = "/w/capability/apps";

function accountOption(account: SectionAccount): string {
  if (account.state === "pending") return `${account.displayName}（待授权）`;
  if (account.state === "expired") return `${account.displayName}（授权过期）`;
  if (account.state === "revoked") return `${account.displayName}（已断开）`;
  return account.displayName;
}

function Cleared({ title, body }: { title: string; body: string }) {
  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <SectionHeading as="h2" variant="heading">
        {title}
      </SectionHeading>
      <p className="max-w-sm text-body-sm text-muted-foreground">{body}</p>
    </section>
  );
}

/**
 * The mail or calendar entry, read-only for one signed-in member. The server resolves the
 * caller's own connection rows from the session and the private workspace; an account without a
 * usable authorization shows how to connect again and none of its earlier content.
 */
type PageProps = { section: ConnectedSection; uid: string };
type DirectoryResult = UseQueryResult<WorkspaceDirectory>;

export function ConnectedPage({
  directory,
  ...props
}: PageProps & { directory?: DirectoryResult }) {
  return directory ? (
    <ReaderPage {...props} directory={directory} />
  ) : (
    <StandaloneReader {...props} />
  );
}

function StandaloneReader(props: PageProps) {
  const directory = useWorkspaceDirectory(props.uid);
  return <ReaderPage {...props} directory={directory} standalone />;
}

function ReaderPage({
  section,
  uid,
  directory,
  standalone,
}: PageProps & { directory: DirectoryResult; standalone?: boolean }) {
  const [tutorial, showTutorial] = useState("");
  const [help, toggleHelp] = useState(false);
  const [expiredUid, expire] = useState<string>();
  const calendar = section === "calendar";
  const cache = useQueryClient();
  // A different account in the answer disables every read below, including the connection rows.
  const sameAccount = expiredUid !== uid && !directory.isError && directory.data?.uid === uid;
  const privateSpace = sameAccount
    ? directory.data?.spaces.find((space) => space.kind === "private")
    : undefined;
  const connected = useConnectedAccounts(uid, section, privateSpace?.id);
  const [chosen, setChosen] = useState<string | null>(null);
  useConnectedSignals(
    privateSpace?.id ?? (calendar && sameAccount ? directory.data?.spaces[0]?.id : undefined),
    (initial) => {
      if (privateSpace)
        refreshActive(cache, ["torchling", uid, "connected", section, privateSpace.id], {
          initial,
          exact: true,
        });
      if (calendar) {
        if (standalone) refreshActive(cache, ["torchling", "directory", uid], { initial });
        // The opening snapshot is already covered by the reader's mount. The stream
        // can queue behind all the work reads on a connection-limited transport.
        if (!initial) {
          refreshActive(cache, [...workScheduleKey, uid]);
          if (privateSpace) refreshActive(cache, ["torchling", uid, "torchlink", privateSpace.id]);
        }
      }
    },
  );
  const content = connected.isError ? undefined : connected.data?.content;
  const accounts = connected.isError ? [] : (connected.data?.accounts ?? []);
  const account =
    accounts.find((entry) => entry.id === chosen) ??
    accounts.find((entry) => entry.id === content?.accountId) ??
    accounts.find((entry) => entry.state === "connected") ??
    accounts[0];
  const preview = content?.preview === true;
  const contentAvailable =
    account?.state === "connected" &&
    content?.available === true &&
    (!content.accountId || content.accountId === account.id) &&
    (!preview ||
      (content.accountId === account.id &&
        content.canSend === false &&
        content.readOnly === true &&
        content.external === false));
  const access = connected.error instanceof ConnectedAccessError ? connected.error.code : null;
  const title = section === "mail" ? "邮件" : "日程";
  const noun = section === "mail" ? "邮箱" : "日历";

  // The server says this session belongs to another account: show nothing this page had read.
  if (
    expiredUid === uid ||
    (directory.error instanceof ConnectedAccessError && directory.error.code === "UNAUTHENTICATED")
  ) {
    return <Cleared title="登录状态已变化" body={`请重新登录后打开${title}页面。`} />;
  }
  if (directory.data && directory.data.uid !== uid) {
    return <Cleared title="账号已切换" body={`请重新打开${title}页面。`} />;
  }

  if (directory.isError) {
    return (
      <div className="space-y-2 p-4">
        <Notice tone="error">工作空间不可用。</Notice>
        <Button variant="outline" size="sm" onClick={() => void directory.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  if (directory.isPending) {
    return (
      <p role="status" className="p-6 text-body-sm text-muted-foreground">
        正在读取连接状态…
      </p>
    );
  }

  if (!privateSpace && !calendar) {
    return (
      <div className="space-y-2 p-4">
        <Notice tone="error">工作空间不可用。</Notice>
        <Button variant="outline" size="sm" onClick={() => void directory.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  if (access === "UNAUTHENTICATED" || access === "ACCOUNT_CHANGED") {
    return <Cleared title="账号已切换" body={`请重新打开${title}页面。`} />;
  }

  if (
    !calendar &&
    (access === "SPACE_NOT_ALLOWED" || access === "NO_TENANT" || access === "FORBIDDEN")
  ) {
    return <Cleared title={`无权读取${title}`} body="当前工作空间不允许读取这项连接。" />;
  }

  if (!calendar && connected.isError && access !== "UNAVAILABLE") {
    return (
      <div className="space-y-2 p-4">
        <Notice tone="error">
          {access === "NO_PRIVATE_SPACE" ? "工作空间不可用。" : "无法读取连接状态。"}
        </Notice>
        <Button variant="outline" size="sm" onClick={() => void connected.refetch()}>
          重试
        </Button>
      </div>
    );
  }

  const heading = (
    <>
      <SectionHeading as="h2" variant="heading">
        {title}
      </SectionHeading>
      {accounts.length > 1 && account && (
        <OptionSelect
          aria-label={`${noun}账号`}
          value={account.id}
          options={accounts.map((entry) => ({
            value: entry.id,
            label: accountOption(entry),
          }))}
          onValueChange={(value) => setChosen(value)}
        />
      )}
    </>
  );

  if (!calendar && connected.isPending)
    return (
      <p role="status" className="p-4 text-body-sm text-muted-foreground">
        正在读取连接状态…
      </p>
    );
  const blocked = connected.isError || !privateSpace;
  const active = blocked ? undefined : account;
  const reader = active ?? {
    id: "",
    providerLabel: "",
    displayName: "",
    state: "revoked" as const,
  };
  const Reader = section === "mail" ? MailSection : CalendarSection;
  const authorized = !!active && contentAvailable && !connected.isFetching;
  // The tutorial is a separate opt-in help surface, never a substitute for a
  // denied/failed read. Only a fresh and explicitly empty directory can offer it.
  const tutorialAllowed =
    connected.isSuccess &&
    connected.isFetchedAfterMount &&
    !connected.isFetching &&
    directory.isSuccess &&
    !directory.isFetching &&
    Array.isArray(connected.data.accounts) &&
    connected.data.accounts.length === 0 &&
    content?.available === false &&
    content.reason === "no_safe_read_channel" &&
    Object.keys(content).every((key) => key === "available" || key === "reason");
  const connectionBanner = (
    <>
      {authorized && preview ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-tone-jade/25 bg-tone-jade/10 px-4 py-2 text-body-sm"
        >
          <strong className="shrink-0 text-tone-jade">本机只读预览</strong>
          本地演示，不会发送或同步到外部账号。
        </div>
      ) : (
        !authorized && (
          <ReadUnavailable
            label={calendar ? "外部日历" : title}
            retry={blocked ? () => void connected.refetch() : undefined}
          >
            {tutorialAllowed ? (
              <details className="text-body-sm">
                <summary className="cursor-pointer">未连接{noun}，请联系企业管理员启用。</summary>
                <p>管理员启用后，可查看如何连接个人账号。</p>
                <Link
                  to={connectEntry}
                  className="text-link"
                  onClick={(event) => {
                    event.preventDefault();
                    toggleHelp(true);
                  }}
                >
                  连接账号
                </Link>
              </details>
            ) : (
              <span>
                {!blocked && !connected.isFetching && active?.state === "connected" && (
                  <strong className="me-2">账号已连接</strong>
                )}
                {connected.isFetching
                  ? "正在核实账号…"
                  : blocked
                    ? "读取服务暂不可用。"
                    : !active
                      ? `未连接${noun}，请联系企业管理员启用。`
                      : (stateNote(active.state) ??
                        `暂时无法读取${title}。当前连接尚未开放内容读取。`)}
              </span>
            )}
            {!!active && !blocked && !connected.isFetching && (
              <Link
                to={connectEntry}
                aria-expanded={help}
                className={buttonVariants({ variant: "outline", size: "xs" })}
                onClick={(e) => {
                  e.preventDefault();
                  toggleHelp(!help);
                }}
              >
                {active.state === "expired" ? "重新连接" : "连接说明"}
              </Link>
            )}
            {!!active && !blocked && !connected.isFetching && (
              <Button size="xs" variant="ghost" onClick={() => void connected.refetch()}>
                重新检查
              </Button>
            )}
          </ReadUnavailable>
        )
      )}
      {help && !authorized && !blocked && (
        <section
          aria-label="连接说明"
          className="flex flex-wrap items-center gap-3 border-b bg-card px-4 py-3 text-body-sm"
        >
          <p className="max-w-3xl">
            请联系企业管理员启用{noun}
            连接及个人读取权限，再用本人的账号完成授权。返回此页点击“重新检查”。仅浏览应用目录无法完成授权。
          </p>
          {directory.data?.admin === true && (
            <Link className="inline-flex items-center gap-1 text-link underline" to={connectEntry}>
              前往应用中心配置
              <ExternalLink aria-hidden className="size-3.5" />
            </Link>
          )}
          <Button size="sm" variant="ghost" onClick={() => toggleHelp(false)}>
            收起说明
          </Button>
        </section>
      )}
    </>
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {!calendar && connectionBanner}
      <section aria-label="阅读区" className="min-h-0 flex flex-1 flex-col">
        {tutorialAllowed && (
          <>
            {" "}
            <TorchlingModal
              size="xl"
              layout="reader"
              open={
                tutorial ===
                JSON.stringify([uid, privateSpace?.id ?? "", section, connected.dataUpdatedAt])
              }
              onClose={() => showTutorial("")}
              title="本地演示　只读预览"
              subtitle={<>离线教学示例，未连接{noun}，不会发送或同步。</>}
              closeLabel="退出示例"
            >
              <Reader
                tutorial
                uid={uid}
                spaceId={privateSpace?.id ?? ""}
                heading={heading}
                onUnauthorized={() => expire(uid)}
                account={reader}
                contentAvailable={false}
                preview={false}
              />
            </TorchlingModal>
          </>
        )}

        <Reader
          key={JSON.stringify([
            uid,
            privateSpace?.id,
            calendar ? "calendar" : [reader.id, reader.state, preview],
          ])}
          connectionBanner={calendar ? connectionBanner : undefined}
          nativeSpaces={
            calendar
              ? directory.data.spaces.filter((s) =>
                  ["private", "project", "shared", "ai-organization"].includes(s.kind),
                )
              : undefined
          }
          workSpaces={calendar ? scheduleSpaces(directory.data.spaces) : undefined}
          heading={heading}
          uid={uid}
          spaceId={privateSpace?.id ?? ""}
          onUnauthorized={() => expire(uid)}
          account={reader}
          example={
            tutorialAllowed ? (
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    showTutorial(
                      JSON.stringify([
                        uid,
                        privateSpace?.id ?? "",
                        section,
                        connected.dataUpdatedAt,
                      ]),
                    )
                  }
                >
                  体验示例
                </Button>
              </div>
            ) : undefined
          }
          contentAvailable={authorized}
          preview={preview}
        />
      </section>
    </div>
  );
}
