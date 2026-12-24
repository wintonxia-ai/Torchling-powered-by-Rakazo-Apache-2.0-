import type { PolicyTuning } from "@rakazo/contracts/stage-a";
import { defaultStandardBody } from "@rakazo/contracts/stage-a";
import { Button } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { PolicyCustomizer } from "../../settings/standards/PolicyCustomizer";
import type { Publication } from "./studio";
import { orgRequest, useStudio } from "./studio";

type ManagedPublication = Publication & { tuning?: PolicyTuning | null };
type ManagedStandard = { publication: ManagedPublication | null };

export function NormCustomizer() {
  const { uid, home, admin } = useStudio();
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const latest = useQuery({
    queryKey: ["org-studio", uid, home, "customizer"],
    enabled: admin && open,
    staleTime: 0,
    refetchOnMount: "always",
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      orgRequest<ManagedStandard>("enterprise-standards?manage=1", home, undefined, signal),
  });
  const publish = useMutation({
    mutationFn: (draft: {
      content: string;
      tuning: PolicyTuning;
      baseRevision: number;
      title: string;
      scope: string;
      version: string;
    }) => orgRequest("enterprise-standards", home, draft),
    onSuccess: async () => {
      setOpen(false);
      await cache.invalidateQueries({ queryKey: ["org-studio", uid, home] });
    },
  });
  if (!admin) return null;
  const current = latest.data?.publication;
  const baseRevision = current?.revision ?? 0;
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        1 分钟定制本企业规范
      </Button>
      {open && (
        <TorchlingModal
          open={open}
          title="1 分钟定制本企业规范"
          size="xl"
          busy={publish.isPending}
          onClose={() => {
            if (!publish.isPending) setOpen(false);
          }}
        >
          {latest.isError ? (
            <Notice tone="error">{latest.error.message}</Notice>
          ) : latest.isPending ? (
            <p>正在读取现行规范…</p>
          ) : (
            <PolicyCustomizer
              busy={publish.isPending || latest.isFetching}
              source={{
                content: current?.content ?? defaultStandardBody,
                version: `V${baseRevision + 1}.0`,
                tuning: current?.tuning,
              }}
              cancel={() => setOpen(false)}
              publish={(content, tuning) =>
                publish.mutate({
                  baseRevision,
                  title: current?.title ?? "企业规范",
                  scope: current?.scope ?? "全企业私人和公共 Bot",
                  version: `V${baseRevision + 1}.0`,
                  content,
                  tuning,
                })
              }
            />
          )}
          {publish.isError && <Notice tone="error">{publish.error.message}</Notice>}
        </TorchlingModal>
      )}
    </>
  );
}
