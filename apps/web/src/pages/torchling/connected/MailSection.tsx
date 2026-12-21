import { Badge, Button, Input, SectionHeading } from "@rakazo/ui-web";
import { skipToken, useQuery } from "@tanstack/react-query";
import { MailOpen, Paperclip } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import type { MailDetail, MailSummary } from "./content";
import { fetchMailbox, fetchMailDetail } from "./content";
import { mailExamples } from "./Examples";
import type { MailFolder, SectionAccount } from "./model";
import { folderLabel, mailDay, mailFolders } from "./model";
import { ReadUnavailable } from "./ReadUnavailable";

function MailRow({
  item,
  selected,
  open,
}: {
  item: MailSummary;
  selected: boolean;
  open: () => void;
}) {
  return (
    <li
      data-unread={item.unread}
      className={`relative min-w-0 border-b px-4 py-3 motion-safe:transition-colors hover:bg-accent/70 ${selected ? "bg-tone-jade/15 ring-1 ring-inset ring-tone-jade/25" : ""}`}
    >
      <div className="flex min-w-0 items-center gap-2 text-body-sm">
        {item.unread && (
          <span role="img" aria-label="未读" className="size-2 shrink-0 rounded-full bg-primary" />
        )}
        <span className={`min-w-0 flex-1 truncate ${item.unread ? "font-semibold" : ""}`}>
          {item.from}
        </span>
        <time dateTime={item.receivedAt} className="shrink-0 text-caption text-muted-foreground">
          {mailDay(item.receivedAt, new Date())}
        </time>
      </div>
      <Button
        variant="text"
        size="sm"
        className={`static w-full justify-start text-foreground after:absolute after:inset-0 ${item.unread ? "font-semibold" : "font-normal"}`}
        aria-pressed={selected}
        onClick={open}
      >
        <span className="truncate">{item.subject || "无主题"}</span>
      </Button>
      <p className="pointer-events-none truncate text-label text-muted-foreground">
        {item.preview}
      </p>
    </li>
  );
}

function Message({ mail }: { mail: MailDetail }) {
  return (
    <article className="mx-auto max-w-3xl">
      <header className="space-y-3 border-b px-5 py-4">
        <SectionHeading as="h2" variant="title" className="wrap-anywhere">
          {mail.subject || "无主题"}
        </SectionHeading>
        <div className="flex items-center gap-2">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-body font-medium"
          >
            {mail.from.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <p className="wrap-anywhere text-body-sm font-medium">{mail.from}</p>
            <p className="wrap-anywhere text-label text-muted-foreground">收件人：{mail.to}</p>
            <time className="text-caption text-muted-foreground">
              {new Date(mail.receivedAt).toLocaleString("zh-CN")}
            </time>
          </div>
        </div>
      </header>
      <div className="wrap-anywhere whitespace-pre-wrap p-5 text-body leading-7">{mail.body}</div>
      {mail.attachments?.length ? (
        <ul aria-label="附件" className="flex flex-wrap gap-2 px-5">
          {mail.attachments.map((file) => (
            <li key={file.name}>
              <Badge variant="sky">
                <Paperclip aria-hidden />
                {file.name}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

/** Content requests are scoped to the current account, folder and authorized list. */
export function MailSection({
  uid,
  spaceId,
  onUnauthorized,
  account,
  contentAvailable,
  preview,
  heading,
  example,
  tutorial = false,
}: {
  example?: ReactNode;
  tutorial?: boolean;
  heading: ReactNode;
  uid: string;
  spaceId: string;
  onUnauthorized: () => void;
  account: SectionAccount;
  contentAvailable: boolean;
  preview: boolean;
}) {
  const [folder, setFolder] = useState<MailFolder>("inbox");
  const [messageId, setMessageId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [lesson] = useState(() => (tutorial ? mailExamples() : []));
  const examples = tutorial
    ? lesson.filter((row, i) => (folder === "starred" ? i === 0 : row.folder === folder))
    : undefined;
  const readable = !tutorial && contentAvailable && account.state === "connected";
  const mailbox = useQuery({
    queryKey: tutorial
      ? ["torchling", "tutorial", "mail"]
      : ["torchling", uid, "connected", "mail", spaceId, account.id, folder, preview],
    enabled: readable,
    queryFn: tutorial
      ? skipToken
      : ({ signal }) =>
          fetchMailbox({ preview, spaceId, onUnauthorized, accountId: account.id, folder, signal }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  const items = tutorial
    ? examples
    : readable && !mailbox.isError && !mailbox.isFetching && mailbox.data?.kind === "ready"
      ? mailbox.data.value.items
      : undefined;
  const unread = items?.filter((item) => item.unread).length;
  const visible = items?.filter((item) =>
    [item.subject, item.from, item.preview].some((text) =>
      text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    ),
  );
  const selected = visible?.find((item) => item.id === messageId);
  const exampleLetter = examples?.find((row) => row.id === selected?.id);
  const detail = useQuery({
    queryKey: tutorial
      ? ["torchling", "tutorial", "letter"]
      : [
          "torchling",
          uid,
          "connected",
          "mail",
          spaceId,
          account.id,
          folder,
          "message",
          preview,
          selected?.id,
        ],
    enabled: readable && !!selected,
    queryFn: tutorial
      ? skipToken
      : ({ signal }) =>
          fetchMailDetail({
            preview,
            spaceId,
            onUnauthorized,
            accountId: account.id,
            messageId: selected?.id ?? "",
            signal,
          }),
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        {heading}
        {account.providerLabel && (
          <Badge variant={preview ? "jade" : "secondary"}>{account.providerLabel}</Badge>
        )}
        <span className="truncate text-body-sm font-medium">{account.displayName}</span>
        {readable && <span className="text-label text-muted-foreground">当前邮箱为只读</span>}
        <Input
          hidden={!account.id && !tutorial}
          aria-label="搜索邮件"
          placeholder="搜索发件人、主题和摘要"
          type="search"
          size="sm"
          className="w-full max-w-full sm:ms-auto sm:w-60"
          value={search}
          disabled={!items}
          onChange={(e) => {
            setSearch(e.target.value);
            setMessageId(null);
          }}
        />
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
        <nav
          hidden={!account.id && !tutorial}
          aria-label="邮件文件夹"
          className="flex min-w-0 shrink-0 gap-1 overflow-auto scroll-smooth whitespace-nowrap border-e bg-dialog p-3 md:w-44 md:flex-col xl:w-[188px]"
        >
          {mailFolders.map((entry) => (
            <Button
              size="sm"
              key={entry.id}
              variant={entry.id === folder ? "secondary" : "ghost"}
              aria-pressed={entry.id === folder}
              className="shrink-0 justify-start aria-pressed:bg-tone-jade/15 aria-pressed:text-tone-jade"
              onClick={() => {
                setFolder(entry.id);
                setMessageId(null);
                setSearch("");
              }}
            >
              {entry.label}
              {entry.id === folder && !!unread && (
                <Badge variant="outline" className="ms-auto" aria-label={`${unread} 封未读`}>
                  {unread}
                </Badge>
              )}
            </Button>
          ))}
        </nav>
        <div
          hidden={!account.id && !tutorial}
          className="min-h-32 overflow-auto border-e bg-dialog/60 max-md:max-h-56 md:w-60 md:shrink-0 lg:w-80 xl:w-[340px]"
        >
          {!tutorial && (!readable || mailbox.data?.kind === "unavailable") ? (
            <>
              <SectionHeading variant="title" className="p-4">
                {folderLabel(folder)}
              </SectionHeading>
              <ul aria-label="邮件列表" className="px-4 text-body-sm text-muted-foreground">
                {account.id && <li>暂时无法读取邮件列表。</li>}
              </ul>
              {readable && <ReadUnavailable label="邮件" retry={() => void mailbox.refetch()} />}
            </>
          ) : mailbox.isFetching ? (
            <p role="status" className="p-4 text-body-sm">
              正在读取邮件…
            </p>
          ) : mailbox.isError ? (
            <div className="p-4">
              <Notice tone="error">
                邮件读取失败。
                <Button size="sm" variant="text" onClick={() => void mailbox.refetch()}>
                  重试
                </Button>
              </Notice>
            </div>
          ) : mailbox.data?.kind === "denied" ? (
            <div className="p-4">
              <Notice tone="error">无权读取该账号的邮件。</Notice>
            </div>
          ) : visible?.length ? (
            <ul aria-label="邮件列表">
              {visible.map((item) => (
                <MailRow
                  key={item.id}
                  item={item}
                  selected={item.id === selected?.id}
                  open={() => setMessageId(item.id)}
                />
              ))}
            </ul>
          ) : (
            <p className="p-4 text-body-sm text-muted-foreground">
              {search.trim() ? "没有匹配的邮件。" : `${folderLabel(folder)}没有邮件。`}
            </p>
          )}
        </div>
        <section
          aria-label="邮件详情"
          className="torch-main-canvas min-h-48 min-w-0 flex-1 overflow-auto"
        >
          {!selected ? (
            <div className="mx-auto mt-12 flex max-w-sm flex-col items-center gap-4 p-6 text-center text-body-sm text-muted-foreground">
              <MailOpen className="size-12 text-tone-jade" />
              {items
                ? "选择一封邮件查看详情。"
                : account.id
                  ? "邮件阅读区将在账号可读后显示正文与附件名称。"
                  : null}
              {example}
            </div>
          ) : exampleLetter ? (
            <Message mail={exampleLetter} />
          ) : detail.isFetching ? (
            <p role="status" className="p-4 text-body-sm">
              正在读取邮件详情…
            </p>
          ) : detail.data?.kind === "denied" ? (
            <Notice tone="error">无权读取这封邮件。</Notice>
          ) : detail.data?.kind === "unavailable" ? (
            <ReadUnavailable label="这封邮件" retry={() => void detail.refetch()} />
          ) : !detail.isError &&
            detail.data?.kind === "ready" &&
            detail.data.value.id === selected.id ? (
            <Message mail={detail.data.value} />
          ) : (
            <Notice tone="error">邮件详情读取失败。</Notice>
          )}
        </section>
      </div>
    </div>
  );
}
