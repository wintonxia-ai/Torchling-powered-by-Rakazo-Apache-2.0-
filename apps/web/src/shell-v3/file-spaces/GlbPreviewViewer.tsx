import { DocumentHostModal } from "../../components/doc-host/DocumentReferencesDrawer";
import type { Space } from "./client";

type Props = {
  id: string;
  name: string;
  size: number;
  space: Space;
  close: () => void;
  download: () => void;
};

// Keep legacy callers on the document host's ticket and revocation path.
export default function GlbPreviewViewer({ id, name, size, space, close }: Props) {
  return (
    <DocumentHostModal
      file={{
        url: `/api/v1/torchling/file-spaces/read?${new URLSearchParams({ space: space.id, id })}`,
        space: space.native ?? undefined,
        name,
        size,
      }}
      close={close}
    />
  );
}
