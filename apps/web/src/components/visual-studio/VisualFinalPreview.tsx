import { useEffect, useState } from "react";
import { useVisualConversation } from "../../shell-v3/workbench/companion-session";
import { watch } from "../../stage-a/live/transport";
import { visualAssetFile } from "./visual-turn";

// Disk entries are served inline by the same authenticated, ACL-checked route
// used in the drive. Group-only archives instead require a scoped document ticket.
export function VisualFinalPreview({
  entryId,
  docAssetId,
  alt,
  className,
}: {
  entryId?: string;
  docAssetId?: string;
  alt: string;
  className: string;
}) {
  const scope = useVisualConversation()?.conversation;
  const [image, setImage] = useState<{ scope: typeof scope; id: string; url?: string }>();
  const id = entryId ?? docAssetId;
  useEffect(() => {
    if (!scope || !id) return;
    const controller = new AbortController();
    const { signal } = controller;
    let blobUrl: string | undefined;
    const clear = () => {
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      blobUrl = undefined;
    };
    const deny = () => {
      if (signal.aborted) return;
      clear();
      setImage({ scope, id });
    };
    const unwatch = watch((event) => {
      if (event === "revoked") deny();
    });
    async function resolve() {
      if (!scope || !id) return;
      const file = await visualAssetFile(scope, entryId ? { entryId } : { docAssetId: id }, signal);
      signal.throwIfAborted();
      if (file.url) {
        setImage({ scope, id, url: `${file.url}&preview=1` });
        return;
      }
      const { issue, stream, subscribe, requireActive } = await import("../doc-host/api");
      const ticket = await issue(file, signal, "read");
      if (ticket.detectedMime !== "image/png" || ticket.sizeBytes > 32 * 1024 * 1024)
        throw new Error("Invalid visual archive");
      subscribe(ticket, signal, deny, deny);
      const res = await stream(ticket, signal, ticket.contentUrl);
      const blob = await res.blob();
      requireActive(ticket, signal);
      if (blob.type !== "image/png" || blob.size !== ticket.sizeBytes)
        throw new Error("Invalid visual archive");
      blobUrl = URL.createObjectURL(blob);
      setImage({ scope, id, url: blobUrl });
    }
    void resolve().catch(deny);
    return () => {
      unwatch();
      clear();
    };
  }, [scope, id, entryId]);
  const current = image && image.scope === scope && image.id === id ? image : undefined;
  if (current && !current.url)
    return <span className="text-label text-muted-foreground">终版暂时无法预览</span>;
  return current?.url ? (
    <img
      data-testid="visual-studio-card-thumb"
      className={className}
      src={current.url}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => {
        if (id) setImage({ scope, id });
      }}
    />
  ) : null;
}
