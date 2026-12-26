import { useEffect, useState } from "react";
import { useVisualConversation } from "../../shell-v3/workbench/companion-session";

const previewPath =
  /^\/api\/v1\/torchling\/visual-studio\/sessions\/[A-Za-z0-9_-]+\/(?:drafts|references)\/[A-Za-z0-9_-]+\/preview$/;

// An img request alone cannot select a shared workspace. Keep the blob outside
// the query cache and drop it on scope changes, approval and unmount.
export function VisualPreview({
  src,
  alt,
  ...props
}: {
  src: string;
  alt: string;
  className: string;
}) {
  const conversation = useVisualConversation()?.conversation;
  const [image, setImage] = useState<{ scope: typeof conversation; path: string; url: string }>();
  useEffect(() => {
    if (!conversation || !previewPath.test(src)) return;
    const abort = new AbortController();
    let url: string | undefined;
    async function load(spaceId: string) {
      const res = await fetch(src, {
        headers: { "x-rakazo-space-id": spaceId },
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        signal: abort.signal,
      });
      if (
        !res.ok ||
        res.headers.get("x-torchling-asset-tier") !== "draft-720p-watermarked" ||
        !/^image\/(png|jpeg|webp)$/i.test(res.headers.get("content-type")?.split(";")[0] ?? "")
      )
        return;
      const blob = await res.blob();
      if (abort.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setImage({ scope: conversation, path: src, url });
    }
    void load(conversation.spaceId).catch(() => {
      if (!abort.signal.aborted) setImage(undefined);
    });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, conversation]);
  if (!previewPath.test(src)) return null;
  const shown = conversation
    ? image?.scope === conversation && image.path === src
      ? image.url
      : undefined
    : src;
  return <img {...props} src={shown} alt={alt} />;
}
