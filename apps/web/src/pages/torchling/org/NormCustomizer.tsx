import type { PolicyTuning } from "@rakazo/contracts/stage-a";
import { defaultStandardBody } from "@rakazo/contracts/stage-a";
import { Button } from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { PolicyCustomizer } from "../../settings/standards/PolicyCustomizer";
import {
  cleanNormTitle,
  DEFAULT_NORM_SCOPE,
  nextNormVersion,
  usedNormVersions,
} from "./norm-display";
import type { Publication } from "./studio";
import { orgRequest, useStudio } from "./studio";

type ManagedPublication = Publication & { tuning?: PolicyTuning | null };
type ManagedStandard = {
  publication: ManagedPublication | null;
  history?: Pick<Publication, "version">[];
};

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
  const version = nextNormVersion(
    current?.version,
    usedNormVersions(current?.version, latest.data?.history ?? []),
  );
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        手动微调 / 快速定制
      </Button>
      {open && (
        <TorchlingModal
          open={open}
          title="手动微调 / 快速定制"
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
                version,
                tuning: current?.tuning,
              }}
              cancel={() => setOpen(false)}
              publish={(content, tuning) =>
                publish.mutate({
                  baseRevision,
                  title: cleanNormTitle(current?.title ?? "企业规范"),
                  scope: current?.scope.trim() || DEFAULT_NORM_SCOPE,
                  version,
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
