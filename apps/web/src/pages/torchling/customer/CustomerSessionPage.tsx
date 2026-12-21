import { useLingui } from "@lingui/react/macro";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  SectionHeading,
} from "@rakazo/ui-web";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { useCustomerRead } from "./useCustomerRead";
import "./portal.css";
import { CustomerRefusal, getCustomerChannel } from "./api";
import type { CustomerMessage, CustomerSession } from "./types";

type PortalProps = {
  uid: string;
  onOpenInternalFeature?: (feature: "line1" | "line2" | "takeover" | "replay") => void;
  onSend?: (body: string) => Promise<void>;
};
export function CustomerSessionPage(props: PortalProps) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className="torchling-customer-portal flex min-w-0 flex-1" data-theme="light">
        <PortalSession key={props.uid} {...props} />
      </div>
    </QueryClientProvider>
  );
}
function PortalSession({ uid, onSend }: PortalProps) {
  const { t } = useLingui();
  const channel = useCustomerRead(["torchling", "customer-channel", uid], (signal) =>
    getCustomerChannel(uid, signal),
  );
  if (channel.isError)
    return (
      <section aria-label={t`客户 AI 入口`} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
          <Notice tone="error">
            {channel.error instanceof CustomerRefusal
              ? channel.error.message
              : t`无法核实客户通道内容，操作已暂停。`}
            <Button
              variant="text"
              size="sm"
              className="ms-2"
              onClick={() => void channel.refetch()}
            >{t`重新读取`}</Button>
          </Notice>
        </div>
      </section>
    );
  const data = channel.data;
  if (!data)
    return (
      <p role="status" className="p-4 text-body-sm text-muted-foreground">
        {t`正在读取客户通道…`}
      </p>
    );
  const active = data.sessions.find((item) => item.id === data.activeSessionId) ?? data.sessions[0];
  return (
    <section aria-label={t`客户 AI 入口`} className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
        <div className="grid items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)_280px]">
          <Card>
            <CardContent className="space-y-4">
              <p className="text-body-sm text-muted-foreground">{data.platformName}</p>
              <SectionHeading as="h2" variant="heading">{t`客户 AI 入口`}</SectionHeading>
              <div>
                <p className="text-body-sm text-muted-foreground">{t`当前项目`}</p>
                <p className="font-medium">{data.project.name}</p>
              </div>
              <ul className="space-y-1">
                {data.sessions.map((item) => (
                  <SessionRow key={item.id} session={item} active={item.id === active?.id} />
                ))}
              </ul>
              <div className="space-y-1">
                <p className="text-body-sm text-muted-foreground">{t`客户不是组织成员`}</p>
                <p className="text-body-sm text-muted-foreground">{t`不拥有 Bot`}</p>
                <p className="text-body-sm text-muted-foreground">{t`企业管理员不能默认查阅对话`}</p>
              </div>
            </CardContent>
          </Card>
          <div className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <SectionHeading as="h2" variant="title">
                {active?.name ?? t`项目助手会话`}
              </SectionHeading>
              <Badge variant="secondary">{t`受控服务`}</Badge>
              <Badge variant="outline">{t`客户通道`}</Badge>
            </div>
            <ul className="space-y-3">
              {data.messages.map((message) => (
                <Bubble key={message.id} message={message} />
              ))}
            </ul>
            <Composer
              key={channel.revision}
              onSend={onSend}
              refresh={channel.refetch}
              discard={channel.discard}
            />
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t`项目上下文`}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-body-sm text-muted-foreground">{t`项目`}</p>
                <p className="font-medium">{data.project.name}</p>
              </div>

              <div>
                <p className="text-body-sm text-muted-foreground">{t`资料范围`}</p>
                <p className="font-medium">{data.project.scope}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}

// No employee RPC or workspace provider is loaded in the external portal.
function Composer({
  onSend,
  refresh,
  discard,
}: {
  onSend?: PortalProps["onSend"];
  refresh: () => void;
  discard: () => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState("");
  const send = useMutation({
    mutationFn: async (body: string) => {
      if (onSend) await onSend(body);
    },
    retry: false,
    gcTime: 0,
    onSuccess: refresh,
    onError: discard,
  });
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (onSend && draft.trim() && !send.isPending) send.mutate(draft.trim());
      }}
    >
      <Input
        aria-label={t`向项目助手提问`}
        placeholder={t`向项目助手提问…`}
        value={draft}
        disabled={send.isPending}
        maxLength={4000}
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button type="submit" disabled={!onSend || send.isPending || !draft.trim()}>{t`发送`}</Button>
    </form>
  );
}

function SessionRow({ session, active }: { session: CustomerSession; active: boolean }) {
  return (
    <li
      aria-current={active ? "true" : undefined}
      className={`truncate rounded-lg px-2 py-1 ${active ? "bg-muted font-medium" : "text-muted-foreground"}`}
    >
      {session.name}
    </li>
  );
}

function Bubble({ message }: { message: CustomerMessage }) {
  const { t } = useLingui();
  const customer = message.role === "customer";
  return (
    <li className={`flex ${customer ? "justify-end" : "justify-start"}`}>
      <div className="max-w-[80%] space-y-1">
        <p className="text-body-sm text-muted-foreground">{customer ? t`客户` : t`助手`}</p>
        <div className={`rounded-xl px-3 py-2 ${customer ? "bg-primary/10" : "bg-muted"}`}>
          {message.body}
        </div>
        {message.note ? <p className="text-body-sm text-muted-foreground">{message.note}</p> : null}
      </div>
    </li>
  );
}
