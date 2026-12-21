import { useLingui } from "@lingui/react/macro";
import { Button, OptionSelect, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useState } from "react";
import { DocumentHostModal } from "../../components/doc-host/DocumentReferencesDrawer";
import { visibleLabel } from "../../components/doc-host/types";
import { IconTooltip } from "../../components/IconTooltip";
import { Notice } from "../../components/Notice";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSpaceQueries } from "../../lib/query/query";
import { useBoundSpaceId } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
export function PreviewPane({
  artifactId,
  onViewed,
  onDenied,
  maximized,
  onToggleMaximize,
}: {
  artifactId: string;
  onViewed?: (id: string) => void;
  onDenied?: (id: string) => void;
  maximized: boolean;
  onToggleMaximize: () => void;
}) {
  const { t } = useLingui();
  const space = useBoundSpaceId();
  const [closed, dismiss] = useState<string>();
  const queries = useSpaceQueries();
  const fresh = {
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  } as const;
  const versionsQuery = useQuery(
    queries.artifacts.listVersions.queryOptions({
      input: { familyId: artifactId },
      ...fresh,
    }),
  );
  const versions =
    versionsQuery.isError || versionsQuery.isFetching ? null : (versionsQuery.data ?? null);
  const [pickedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const selectedVersionId =
    versions && pickedVersionId && versions.some((row) => row.id === pickedVersionId)
      ? pickedVersionId
      : (versions?.[0]?.id ?? null);
  function revalidate() {
    void versionsQuery.refetch();
  }
  useEventListener(window, "focus", revalidate);
  useEventListener(window, "pageshow", (event) => {
    if (event.persisted) revalidate();
  });
  const file:
    | (NonNullable<typeof versions>[number] & {
        docId?: string;
        revisionId?: string;
        size?: number;
      })
    | undefined = versions?.find((row) => row.id === selectedVersionId);
  const loaded = !!file;
  const failure = versionsQuery.error;
  useEffect(() => {
    if (loaded) onViewed?.(artifactId);
    if (
      failure &&
      typeof failure === "object" &&
      "code" in failure &&
      ["UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND"].includes(String(failure.code))
    )
      onDenied?.(artifactId);
  }, [artifactId, failure, loaded, onDenied, onViewed]);

  return (
    <section
      aria-label={file ? visibleLabel(file.name) : t`Preview`}
      className="flex min-w-0 flex-1 flex-col"
    >
      <header className="flex items-center gap-3 border-b border-border px-6 py-3">
        <div className="min-w-0 flex-1">
          <SectionHeading as="h2" variant="title" className="truncate">
            {file && visibleLabel(file.name)}
          </SectionHeading>
        </div>
        {versions && versions.length > 1 && selectedVersionId ? (
          <OptionSelect
            aria-label={t`Version`}
            className="w-auto shrink-0 text-body-sm"
            value={selectedVersionId}
            options={versions.map((entry) => ({
              value: entry.id,
              label: `v${entry.version} (${formatRelativeTime(entry.createdAt)})`,
            }))}
            onValueChange={(value) => {
              dismiss(undefined);
              setSelectedVersionId(value);
            }}
          />
        ) : null}
        {file && (
          <IconTooltip label={maximized ? t`Show list` : t`Maximize`}>
            <Button
              variant="outline"
              size="icon"
              aria-label={maximized ? t`Show list` : t`Maximize`}
              onClick={onToggleMaximize}
              className="text-muted-foreground"
            >
              {maximized ? (
                <Minimize2 size={15} strokeWidth={1.9} />
              ) : (
                <Maximize2 size={15} strokeWidth={1.9} />
              )}
            </Button>
          </IconTooltip>
        )}
      </header>
      <div className="grid flex-1 place-items-center p-5">
        {failure ? (
          <Notice tone="error">{errorText(failure, t`Could not load this artifact.`)}</Notice>
        ) : !file ? (
          <Spinner aria-label={t`Loading…`} />
        ) : (
          <>
            <Button onClick={() => dismiss(undefined)}>打开文档</Button>
            {closed !== file.id && (
              <DocumentHostModal
                file={{
                  docId: file.docId,
                  revisionId: file.revisionId,
                  name: file.name,
                  space,
                  size: file.size ?? 0,
                  url: `/api/v1/torchling/artifacts/${encodeURIComponent(file.id)}`,
                }}
                close={() => dismiss(file.id)}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
