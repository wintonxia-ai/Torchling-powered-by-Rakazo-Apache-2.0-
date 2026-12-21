import { useLingui } from "@lingui/react/macro";

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Empty,
  EmptyHeader,
  EmptyTitle,
  SectionHeading,
} from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { useEffect, useState } from "react";
import { Notice } from "../../../components/Notice";
import type { ReplayRow, ReplaySource } from "./api";
import { CustomerRefusal, getReplayDetail, getReplayList } from "./api";
import { useCustomerRead } from "./useCustomerRead";

const stamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function time(at: string) {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : stamp.format(date);
}

export function AdminCustomerReplayPage({ uid, spaceId }: { uid: string; spaceId?: string }) {
  const { t } = useLingui();
  const key = ["torchling", "customer-replay", uid, spaceId ?? ""];
  const list = useCustomerRead(key, (signal) => getReplayList(spaceId, signal));
  const data = list.data;
  const scope = [...key, String(list.revision)];
  return (
    <section aria-label={t`客户服务回放`} className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
        <header className="space-y-1">
          <SectionHeading as="h2" variant="heading">{t`客户服务回放`}</SectionHeading>
          <p className="text-body-sm text-muted-foreground">{t`内部管理员可见，非管理员看不到`}</p>
        </header>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{t`上海当日有效`}</Badge>
          <Badge variant="outline">{t`默认禁导出`}</Badge>
        </div>
        <Notice tone="warning">
          {t`客户侧企业管理员不默认查阅。回放不写入内部会话记忆。客户数据只保留到当天（北京时间 Asia/Shanghai），过了当天不再保留。导出默认关闭。`}
        </Notice>
        {list.isError || (data && !data.permissions.canReplay) ? (
          <Notice tone={list.error instanceof CustomerRefusal || data ? "warning" : "error"}>
            {list.error instanceof CustomerRefusal
              ? list.error.message
              : data
                ? t`无权访问客户回放，请核对登录状态与权限。`
                : t`无法核实客户回放列表，操作已暂停。`}

            <Button
              variant="text"
              size="sm"
              className="ms-2"
              onClick={() => void list.refetch()}
            >{t`重新读取`}</Button>
          </Notice>
        ) : !data ? (
          <p role="status" className="text-body-sm text-muted-foreground">
            {t`正在读取回放列表…`}
          </p>
        ) : (
          <ReplayContent
            key={JSON.stringify(scope)}
            data={data}
            scope={scope}
            spaceId={spaceId}
            discard={list.discard}
          />
        )}
      </div>
    </section>
  );
}

function ReplayContent({
  data,
  scope,
  spaceId,
  discard,
}: {
  data: Awaited<ReturnType<typeof getReplayList>>;
  scope: string[];
  spaceId?: string;
  discard: () => void;
}) {
  const { t } = useLingui();
  const [selected, select] = useState<{ source: ReplaySource; id: string }>();
  const [hidden, setHidden] = useState(false);
  const showLines = data.permissions.canDualLine && !hidden;
  const records = data.records;
  function detail(source: ReplaySource, row: ReplayRow) {
    return selected?.source === source && selected.id === row.id ? (
      <RecordDetail
        key={source + row.id}
        source={source}
        row={row}
        scope={scope}
        spaceId={spaceId}
        discard={discard}
        hideLines={() => setHidden(true)}
      />
    ) : null;
  }
  function lineAction(source: "lines/1" | "lines/2", row: ReplayRow) {
    return (
      detail(source, row) ?? (
        <Button variant="text" size="sm" onClick={() => select({ source, id: row.id })}>
          {source === "lines/1" ? t`查看摘要` : t`查看正文`}
        </Button>
      )
    );
  }
  const replay =
    selected?.source === "replays" ? records.find((r) => r.id === selected.id) : undefined;
  return (
    <>
      <div
        className={replay ? "grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]" : "min-w-0"}
      >
        <div className="min-w-0">
          {records.length ? (
            <Table aria-label={t`客户回放列表`}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`客户`}</TableHead>
                  <TableHead>{t`用户`}</TableHead>
                  <TableHead>{t`项目`}</TableHead>
                  <TableHead>{t`场景`}</TableHead>
                  <TableHead>{t`助手`}</TableHead>
                  <TableHead>{t`时间`}</TableHead>
                  <TableHead>{t`操作`}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((record) => (
                  <TableRow
                    key={record.id}
                    data-state={record.id === replay?.id ? "selected" : undefined}
                  >
                    <TableCell className="truncate">{record.customerKey}</TableCell>
                    <TableCell className="truncate">{record.userKey}</TableCell>
                    <TableCell className="truncate">{record.projectId}</TableCell>
                    <TableCell className="truncate">{record.purpose}</TableCell>
                    <TableCell className="truncate">{record.botId}</TableCell>
                    <TableCell className="truncate">{time(record.createdAt)}</TableCell>
                    <TableCell>
                      <Button
                        variant="text"
                        size="sm"
                        aria-pressed={record.id === replay?.id}
                        onClick={() => select({ source: "replays", id: record.id })}
                      >{t`回放`}</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{t`当日暂无可回放记录`}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          )}
        </div>
        {replay ? <ReplayPanel record={replay}>{detail("replays", replay)}</ReplayPanel> : null}
      </div>
      {showLines ? (
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>{t`线一`}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.dualLine1.length ? (
                <Table aria-label={t`线一`}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t`时间`}</TableHead>
                      <TableHead>{t`用户`}</TableHead>
                      <TableHead>{t`Bot`}</TableHead>
                      <TableHead>{t`摘要`}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.dualLine1.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="truncate">{time(row.createdAt)}</TableCell>
                        <TableCell className="truncate">{row.userKey}</TableCell>
                        <TableCell className="truncate">{row.botId}</TableCell>
                        <TableCell className="whitespace-pre-wrap break-words">
                          {lineAction("lines/1", row)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className="text-body-sm text-muted-foreground">{t`线一暂无记录`}</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t`线二`}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.dualLine2.length ? (
                <ul className="space-y-3">
                  {data.dualLine2.map((message) => (
                    <li key={message.id} className="space-y-1">
                      <p className="flex flex-wrap gap-2 text-body-sm text-muted-foreground">
                        <span>{time(message.createdAt)}</span>
                        <span>{message.speaker === "admin" ? t`内部管理员` : t`助手`}</span>
                      </p>
                      {lineAction("lines/2", message)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-body-sm text-muted-foreground">{t`线二暂无记录`}</p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </>
  );
}

function RecordDetail({
  scope,
  source,
  row,
  spaceId,
  discard,
  hideLines,
}: {
  scope: string[];
  source: ReplaySource;
  row: ReplayRow;
  spaceId?: string;
  discard: () => void;
  hideLines: () => void;
}) {
  const { t } = useLingui();
  const detail = useCustomerRead([...scope, source, row.id], (signal) =>
    getReplayDetail(source, row, spaceId, signal),
  );
  const status = detail.error instanceof CustomerRefusal ? detail.error.status : undefined;
  useEffect(() => {
    if (status === 401 || (status === 403 && source === "replays")) discard();
    else if (status === 403) hideLines();
  }, [status, source, discard, hideLines]);
  if (detail.isError) return <Notice tone="warning">{t`当前记录不可用。`}</Notice>;
  if (!detail.data) return <span role="status">{t`正在读取…`}</span>;
  return <p className="whitespace-pre-wrap break-words">{detail.data.text}</p>;
}

function ReplayPanel({ record, children }: { record: ReplayRow; children: React.ReactNode }) {
  const { t } = useLingui();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`回放面板`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <p className="text-body-sm text-muted-foreground">{t`隔离键`}</p>
          <p className="font-medium">
            {[record.customerKey, record.userKey, record.projectId, record.purpose].join(" / ")}
          </p>
        </div>
        <div>
          <p className="text-body-sm text-muted-foreground">{t`可见性`}</p>
          <p className="font-medium">{t`仅内部管理员`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {children}
          <Button variant="outline" size="sm" disabled>
            {t`导出申请（默认关闭）`}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
