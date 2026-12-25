import { i18n } from "@lingui/core";
import { t as translate } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { artifactPreviewKind, isAttachmentAudioMimeType } from "@rakazo/contracts";
import { fileSizeParts } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, Spinner } from "@rakazo/ui-web";
import { Code2, Download, FileText, Play } from "lucide-react";

import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import type { ArtifactTarget } from "../../lib/pages/artifact-open";
import {
  downloadArtifact,
  downloadArtifactUrl,
  fetchArtifactBytes,
} from "../../lib/pages/artifact-open";
import { AttachmentPlaybackPausedContext } from "../../lib/pages/attachment-playback-context";
import { selectedSpaceId } from "../../lib/query/rpc";

import { useNearViewport } from "../../lib/use-near-viewport";
import { useWorkbenchDocPane } from "../../shell-v3/workbench/doc-pane-context";
import { BuiCard } from "../ai/primitives";
import { DocumentHostModal } from "../doc-host/DocumentReferencesDrawer";
import type { FileReference } from "../doc-host/types";
import { visibleLabel } from "../doc-host/types";
import { IconTooltip } from "../IconTooltip";

type ArtifactFileCardProps = {
  docId?: string;
  revisionId?: string;
  space?: string;
  conversationId?: string;
  target: ArtifactTarget;
  artifactId: string;
  name: string;
  mimeType: string;
  size: number;
};

export function ArtifactFileCard(props: ArtifactFileCardProps) {
  const { t } = useLingui();

  const previewButton = useRef<HTMLButtonElement>(null);
  const docPane = useWorkbenchDocPane();

  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function startDownload(src?: string) {
    setDownloadError(null);
    try {
      if (src) downloadArtifactUrl(props.name, src);
      else await downloadArtifact(props.target, props.artifactId, props.name, props.mimeType);
    } catch {
      setDownloadError(t`Could not download ${visibleLabel(props.name)}. Try again.`);
    }
  }

  if (!props.docId && isAttachmentAudioMimeType(props.mimeType)) {
    return (
      <BuiCard className="min-w-[280px] p-4 text-foreground">
        <AudioArtifactPreview
          key={JSON.stringify([props.target, props.artifactId, props.mimeType])}
          {...props}
          onDownload={startDownload}
        />
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </BuiCard>
    );
  }

  if (!props.docId && artifactPreviewKind(props.mimeType) === "video") {
    return (
      <div className="w-md max-w-full">
        <VideoArtifactPreview
          key={JSON.stringify([props.target, props.artifactId, props.mimeType])}
          {...props}
          onDownload={startDownload}
        />
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
    );
  }

  const previewFile: FileReference = {
    docId: props.docId,
    revisionId: props.revisionId,
    space: props.space ?? selectedSpaceId() ?? undefined,
    botId: props.conversationId && "botId" in props.target ? props.target.botId : undefined,
    conversationId: props.conversationId,
    url: `/api/v1/torchling/artifacts/${encodeURIComponent(props.artifactId)}`,
    name: props.name,
    size: props.size,
    mime: props.mimeType,
  };

  return (
    <>
      <div>
        <BuiCard className="flex min-w-[280px] overflow-hidden text-start text-foreground">
          <button
            ref={previewButton}
            type="button"
            aria-label={t`Preview ${visibleLabel(props.name)}`}
            onClick={() => {
              if (docPane?.openDoc(previewFile)) return;
              setPreviewOpen(true);
            }}
            className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-start hover:bg-accent"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-muted text-foreground">
              {props.mimeType === "text/html" ? (
                <Code2 size={21} strokeWidth={1.8} />
              ) : (
                <FileText size={21} strokeWidth={1.8} />
              )}
            </span>
            <div className="min-w-0">
              <span className="block truncate text-body font-medium">
                {visibleLabel(props.name)}
              </span>
              <span className="mt-0.5 block text-body-sm text-muted-foreground">
                {formatSize(props.size)}
              </span>
            </div>
          </button>
          {!props.docId && (
            <IconTooltip label={t`Download ${visibleLabel(props.name)}`}>
              <button
                type="button"
                aria-label={t`Download ${visibleLabel(props.name)}`}
                onClick={() => void startDownload()}
                className="grid w-14 shrink-0 place-items-center border-s border-border text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Download size={19} strokeWidth={1.8} />
              </button>
            </IconTooltip>
          )}
        </BuiCard>
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
      {previewOpen && (
        <DocumentHostModal
          file={previewFile}
          close={() => {
            setPreviewOpen(false);
            previewButton.current?.focus();
          }}
        />
      )}
    </>
  );
}

function useArtifactPlayback({ target, artifactId, mimeType }: ArtifactFileCardProps) {
  const [state, setState] = useState<
    { status: "idle" | "loading" | "error" } | { status: "ready"; src: string }
  >({ status: "idle" });
  const lifetime = useRef<{
    cancelled: boolean;
    started: boolean;
    url?: string;
    controller: AbortController;
  }>(null);

  useEffect(() => {
    const current: NonNullable<typeof lifetime.current> = {
      cancelled: false,
      started: false,
      controller: new AbortController(),
    };
    lifetime.current = current;
    return () => {
      current.cancelled = true;
      current.controller.abort();
      if (current.url) URL.revokeObjectURL(current.url);
    };
  }, []);

  function playbackFailed() {
    const current = lifetime.current;
    if (!current || current.cancelled) return;
    if (current.url) URL.revokeObjectURL(current.url);
    current.url = undefined;
    current.started = false;
    setState({ status: "error" });
  }

  async function loadMedia() {
    const current = lifetime.current;
    if (!current || current.cancelled || current.started) return;
    current.started = true;
    setState({ status: "loading" });
    try {
      const bytes = await fetchArtifactBytes(target, artifactId, current.controller.signal);
      if (current.cancelled) return;
      current.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
      setState({ status: "ready", src: current.url });
    } catch {
      if (!current.cancelled) playbackFailed();
    }
  }

  return { state, loadMedia, playbackFailed };
}

type PlayableArtifactProps = ArtifactFileCardProps & {
  onDownload: (src?: string) => Promise<void>;
};

function AudioArtifactPreview({ onDownload, ...props }: PlayableArtifactProps) {
  const { t } = useLingui();
  const name = visibleLabel(props.name);
  const { state, loadMedia } = useArtifactPlayback(props);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (state.status !== "ready") return;
    const player = audio.current;
    void bestEffort("Start attachment audio", player?.play());
    return () => player?.pause();
  }, [state]);

  return (
    <>
      <div className="flex items-center gap-3">
        {state.status !== "ready" ? (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label={t`Play ${name}`}
            aria-busy={state.status === "loading"}
            disabled={state.status === "loading"}
            onClick={() => void loadMedia()}
          >
            <Play />
          </Button>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-body font-medium">{name}</span>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={t`Download ${name}`}
          onClick={() => void onDownload()}
          className="text-muted-foreground"
        >
          <Download strokeWidth={1.8} className="size-[19px]" />
        </Button>
      </div>
      {state.status === "loading" ? (
        <span className="text-body text-muted-foreground">
          <Spinner aria-label={t`Loading preview…`} />
        </span>
      ) : state.status === "error" ? (
        <DownloadError message={t`Could not load this file.`} />
      ) : state.status === "ready" ? (
        // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
        <audio
          ref={audio}
          src={state.src}
          controls
          preload="metadata"
          aria-label={name}
          className="mt-3 w-full"
        />
      ) : null}
    </>
  );
}

function VideoArtifactPreview({ onDownload, ...props }: PlayableArtifactProps) {
  const { t } = useLingui();
  const name = visibleLabel(props.name);
  const { state, loadMedia, playbackFailed } = useArtifactPlayback(props);
  const paused = useContext(AttachmentPlaybackPausedContext);
  const frame = useRef<HTMLDivElement>(null);
  const near = useNearViewport(frame);
  const video = useRef<HTMLVideoElement>(null);
  const startedSrc = useRef<string>(null);
  const [playRequested, setPlayRequested] = useState(false);
  const controls = playRequested && state.status === "ready";
  const preload = useEffectEvent(() => void loadMedia());

  useEffect(() => {
    if (near) preload();
  }, [near]);

  function playLoadedVideo(player: HTMLVideoElement, src: string) {
    startedSrc.current = src;
    void bestEffort("Start attachment video", player.play());
  }

  function play() {
    setPlayRequested(true);
    if (state.status === "ready" && video.current && !paused) {
      playLoadedVideo(video.current, state.src);
    } else {
      void loadMedia();
    }
  }

  useEffect(() => {
    const player = video.current;
    if (!player || !controls || state.status !== "ready") return;
    if (paused) {
      player.pause();
      return;
    }
    if (startedSrc.current === state.src) return;
    playLoadedVideo(player, state.src);
  }, [controls, paused, state]);

  return (
    <>
      <div
        ref={frame}
        className="relative grid aspect-video place-items-center overflow-hidden rounded-2xl bg-muted"
      >
        {state.status === "ready" ? (
          // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
          <video
            ref={video}
            src={state.src}
            controls={controls}
            playsInline
            preload="auto"
            aria-label={name}
            aria-hidden={controls ? undefined : true}
            onError={playbackFailed}
            className="absolute inset-0 h-full w-full object-contain aria-hidden:pointer-events-none"
          />
        ) : null}
        {controls ? null : playRequested && state.status === "loading" ? (
          <Spinner aria-label={t`Loading preview…`} />
        ) : (
          <IconTooltip label={t`Play ${name}`}>
            <Button
              variant="secondary"
              size="icon-lg"
              aria-label={t`Play ${name}`}
              className={
                state.status === "ready" ? "relative bg-background hover:bg-card" : undefined
              }
              onClick={play}
            >
              <Play />
            </Button>
          </IconTooltip>
        )}
        <div className="absolute end-2 top-2">
          <IconTooltip label={t`Download ${name}`}>
            <Button
              variant="secondary"
              size="icon"
              className={state.status === "ready" ? "bg-background hover:bg-card" : undefined}
              aria-label={t`Download ${name}`}
              onClick={() => void onDownload(state.status === "ready" ? state.src : undefined)}
            >
              <Download />
            </Button>
          </IconTooltip>
        </div>
      </div>
      {playRequested && state.status === "error" ? (
        <DownloadError message={t`Could not play that clip.`} />
      ) : null}
    </>
  );
}

export function VideoPreview({ bytes, name }: { bytes: Uint8Array; name: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "video/mp4" }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [bytes]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: Attachment playback has no caption track supplied by the author.
    <video
      src={src}
      controls
      playsInline
      preload="metadata"
      aria-label={name}
      className="h-full w-full object-contain"
    />
  );
}

function DownloadError({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-2 text-start text-body-sm text-destructive">
      {message}
    </div>
  );
}

function formatSize(bytes: number): string {
  const parts = fileSizeParts(bytes, i18n.locale || "en");
  if (!parts) return "";
  const size = parts.amount;
  switch (parts.unit) {
    case "B":
      return translate`${size} B`;
    case "KB":
      return translate`${parts.amount} KB`;
    case "MB":
      return translate`${parts.amount} MB`;
    case "GB":
      return translate`${parts.amount} GB`;
    case "TB":
      return translate`${parts.amount} TB`;
  }
}
