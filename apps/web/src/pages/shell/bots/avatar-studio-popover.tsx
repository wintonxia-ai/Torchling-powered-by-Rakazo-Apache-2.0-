import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { BotAvatarSet } from "@rakazo/contracts";
import { BOT_COLOR_LIST, BotAvatarValueSchema, resolveBotAvatarSet } from "@rakazo/contracts";
import {
  botLookState,
  botLookWithColor,
  botLookWithShape,
  SHIPPED_BOT_AVATAR_SHAPE_KEYS,
  TORCHLING_AVATAR_ROLES,
  torchlingAvatarRole,
} from "@rakazo/core";
import {
  BotAvatar,
  BotShapePreview,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  defaultBotAvatarValue,
  FieldError,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { Button } from "@rakazo/ui-web/components/ui/button";
import { Check, Pencil, Sparkles, Upload, X } from "lucide-react";
import type { ClipboardEvent, DragEvent } from "react";
import { useEffect, useRef, useState } from "react";

const colorNames: Record<string, string> = {
  white: "白色",
  violet: "紫色",
  green: "翠绿色",
  orange: "橙色",
  cyan: "青色",
  blue: "蓝色",
  yellow: "金黄色",
  brown: "棕色",
  red: "红色",
  magenta: "粉色",
  gray: "灰色",
};

/**
 * The shape grid and color row for a bot's look. With `organicIdentities`, the grid also offers
 * the organic body each identity draws (for a bot that has no id yet); without them, "Default"
 * restores the bot's own organic body.
 */
export function BotLookPicker({
  value,
  identity,
  organicIdentities,
  avatarSet = "organic",
  onAvatarSetChange,
  privateStudio,
  onChange,
}: {
  value: string;
  identity?: string;
  organicIdentities?: readonly string[];
  avatarSet?: BotAvatarSet;
  privateStudio?: boolean;
  onAvatarSetChange?: (set: BotAvatarSet, value: string) => void;
  onChange: (value: string, identity?: string) => void;
}) {
  const chinese = privateStudio || i18n.locale?.startsWith("zh");
  const {
    photo,
    shapeIndex,
    color: currentColor,
    defaultLook: isDefaultLook,
  } = botLookState(value);

  return (
    <div className="space-y-4">
      {onAvatarSetChange ? (
        <Tabs
          value={avatarSet}
          onValueChange={(next) =>
            onAvatarSetChange(resolveBotAvatarSet(next), defaultBotAvatarValue(value))
          }
        >
          <TabsList className="w-full" aria-label={chinese ? "头像类型" : t`Icon set`}>
            <TabsTrigger value="organic" className="flex-1">
              {chinese ? "形象与颜色" : <Trans>Original</Trans>}
            </TabsTrigger>
            <TabsTrigger value="rakazo" className="flex-1">
              炬灵
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
      {avatarSet === "rakazo" ? (
        <fieldset className="grid grid-cols-3 gap-2" aria-label="炬灵头像">
          {TORCHLING_AVATAR_ROLES.map((role) => {
            const selected = isDefaultLook && torchlingAvatarRole(value, identity).id === role.id;
            return (
              <button
                key={role.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange(role.color)}
                className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border border-transparent px-2 py-2 text-label text-muted-foreground hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-border aria-pressed:bg-secondary aria-pressed:font-medium aria-pressed:text-foreground"
              >
                <BotAvatar color={role.color} size={36} avatarSet="rakazo" activity="idle" />
                {role.name}
              </button>
            );
          })}
        </fieldset>
      ) : (
        <>
          <div>
            {organicIdentities ? null : (
              <div className="mb-2 flex items-center justify-between">
                <div className="text-caption font-medium tracking-wider text-muted-foreground uppercase">
                  <Trans>Shape</Trans>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  data-testid="avatar-studio-default"
                  aria-pressed={isDefaultLook}
                  onClick={() => {
                    const next = defaultBotAvatarValue(value);
                    if (next !== value) onChange(next);
                  }}
                  className={`px-3 py-1 text-label font-medium transition-colors ${
                    isDefaultLook
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Trans>Default</Trans>
                </Button>
              </div>
            )}
            <div
              className={`grid place-items-center gap-2 ${organicIdentities ? "grid-cols-4 sm:grid-cols-8 sm:gap-1" : "grid-cols-4"}`}
            >
              {organicIdentities?.map((organicIdentity, index) => (
                <BotShapePreview
                  key={organicIdentity}
                  identity={organicIdentity}
                  label={chinese ? `自然形象 ${index + 1}` : t`Shape ${index + 1}`}
                  color={currentColor}
                  selected={isDefaultLook && identity === organicIdentity}
                  onClick={() => onChange(currentColor, organicIdentity)}
                />
              ))}
              {SHIPPED_BOT_AVATAR_SHAPE_KEYS.map((key, index) => (
                <BotShapePreview
                  key={key}
                  shapeIndex={index}
                  label={chinese ? undefined : key}
                  color={currentColor}
                  selected={shapeIndex === index}
                  onClick={() => onChange(botLookWithShape(currentColor, index))}
                />
              ))}
            </div>
          </div>

          <div>
            {organicIdentities ? null : (
              <div className="mb-2 text-caption font-medium tracking-wider text-muted-foreground uppercase">
                <Trans>Color</Trans>
              </div>
            )}
            <div className="grid grid-cols-6 place-items-center gap-2">
              {BOT_COLOR_LIST.map(({ hex: color, id, name }) => {
                const selected = currentColor.toLowerCase() === color.toLowerCase() && !photo;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => onChange(botLookWithColor(value, color))}
                    aria-label={chinese ? (colorNames[id] ?? name) : t`Color ${color}`}
                    aria-pressed={selected}
                    className={`size-6 rounded-full border transition-transform hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring ${
                      selected
                        ? "scale-105 border-transparent ring-2 ring-foreground ring-offset-2 ring-offset-popover"
                        : "border-border"
                    }`}
                    style={{ backgroundColor: color }}
                  />
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export interface AvatarStudioPopoverProps {
  value: string;
  identity?: string;
  status?: string;
  avatarSet?: BotAvatarSet;
  size?: number;
  organicIdentities?: readonly string[];
  onChange: (value: string, avatarSet?: BotAvatarSet, identity?: string) => void;
  disabled?: boolean;
  /** Keep the bottom-right pencil edit badge permanently visible on editable living cards. */
  alwaysShowEditBadge?: boolean;
  /** Asks the bot for pictures of itself in its chat; offered when its bots can make images. */
  onGenerate?: () => void;
}

export function AvatarStudioPopover({
  value,
  identity,
  status,
  avatarSet = "organic",
  organicIdentities,
  size = 72,
  onChange,
  disabled = false,
  alwaysShowEditBadge = false,
  onGenerate,
}: AvatarStudioPopoverProps) {
  const privateStudio = !!organicIdentities;
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"bot" | "upload">("bot");
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [imageError, fail] = useState("");
  const preview = useRef<string | null>(null);
  function release() {
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = null;
  }
  useEffect(() => release, []);
  function changeOpen(next: boolean) {
    release();
    fail("");
    setDragOver(false);
    setOpen(next);
  }

  function restoreDefaultAvatar() {
    const next = defaultBotAvatarValue(value);
    if (next !== value) onChange(next);
  }

  async function processImageFile(file: File) {
    release();
    fail("");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      return fail("请选择 PNG、JPEG 或 WebP 图片，不支持 SVG 或 GIF");
    if (!file.size || file.size > 5 * 1024 * 1024) return fail("请选择不超过 5 MB 的非空图片");
    const src = URL.createObjectURL(file);
    preview.current = src;
    const img = new Image();
    try {
      img.src = src;
      await img.decode();
      if (preview.current !== src) return;
      const { naturalWidth: width, naturalHeight: height } = img;
      if (!width || !height || width * height > 32000000)
        return fail("图片尺寸无效或过大，请缩小后再试");
      const canvas = document.createElement("canvas");
      const size = 256;
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return fail("无法处理图片，请重试");
      const side = Math.min(width, height);
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
      const photo = BotAvatarValueSchema.safeParse(canvas.toDataURL("image/webp", 0.9));
      if (!photo.success) return fail("图片转换失败，请选择其他图片");
      onChange(photo.data);
      changeOpen(false);
    } catch {
      if (preview.current === src) fail("图片无法读取，请选择其他图片");
    } finally {
      if (preview.current === src) release();
    }
  }

  function handleDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void processImageFile(file);
  }

  function handlePaste(event: ClipboardEvent<HTMLButtonElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item?.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) {
        void processImageFile(file);
        break;
      }
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => changeOpen(true)}
        className="group relative cursor-pointer rounded-2xl outline-none transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={privateStudio ? "自定义 Bot 头像" : t`Customize bot avatar`}
        data-testid="avatar-studio-trigger"
      >
        <BotAvatar
          color={value}
          identity={identity}
          size={size}
          status={status}
          avatarSet={avatarSet}
        />
        <div
          data-testid="avatar-edit-badge"
          aria-hidden="true"
          className={`absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full border-2 border-background bg-secondary text-foreground shadow-md transition group-hover:scale-110 ${privateStudio || alwaysShowEditBadge ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100"}`}
        >
          <Pencil size={12} strokeWidth={2.2} />
        </div>
      </button>

      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent
          showCloseButton={false}
          className="w-[360px] max-h-[90dvh] max-w-[calc(100vw-2rem)] gap-4 overflow-y-auto rounded-3xl p-6 sm:max-w-[360px]"
          data-testid="avatar-studio"
        >
          <DialogHeader className="flex-row items-center justify-between space-y-0">
            <DialogTitle className="text-body font-semibold tracking-tight">
              {privateStudio ? "头像工作室" : <Trans>Avatar Studio</Trans>}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {privateStudio ? (
                "选择炬灵头像、形象与颜色，或上传图片"
              ) : (
                <Trans>Choose a bot shape, color, or upload an image</Trans>
              )}
            </DialogDescription>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              onClick={() => changeOpen(false)}
              className="rounded-full text-muted-foreground"
              aria-label={privateStudio ? "关闭" : t`Close`}
            >
              <X size={16} />
            </Button>
          </DialogHeader>

          <div className="flex flex-col items-center justify-center py-2">
            <BotAvatar
              color={value}
              identity={identity}
              size={78}
              status={status}
              avatarSet={avatarSet}
            />
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(next) => {
              release();
              fail("");
              setActiveTab(next as "bot" | "upload");
            }}
            className="gap-4"
          >
            <div className="flex items-center justify-between border-b border-border pb-1">
              <TabsList className="rounded-full">
                <TabsTrigger value="bot" className="rounded-full px-3 text-label">
                  {privateStudio ? "内置头像" : <Trans>Bot</Trans>}
                </TabsTrigger>
                <TabsTrigger value="upload" className="rounded-full px-3 text-label">
                  {privateStudio ? "上传图片" : <Trans>Upload</Trans>}
                </TabsTrigger>
              </TabsList>

              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => {
                  release();
                  fail("");
                  restoreDefaultAvatar();
                }}
                className="text-label text-muted-foreground"
              >
                {privateStudio ? "重置" : <Trans>Reset</Trans>}
              </Button>
            </div>

            <TabsContent value="bot" className="pt-1" data-testid="avatar-studio-bot-tab">
              <BotLookPicker
                value={value}
                identity={identity}
                avatarSet={avatarSet}
                privateStudio={privateStudio}
                organicIdentities={organicIdentities}
                onChange={(next, picked) =>
                  picked ? onChange(next, "organic", picked) : onChange(next)
                }
                onAvatarSetChange={(set, next) => onChange(next, set)}
              />
            </TabsContent>
            <TabsContent value="upload">
              <button
                type="button"
                aria-label={privateStudio ? "选择头像图片" : t`Image upload area`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                onPaste={handlePaste}
                onClick={() => fileInputRef.current?.click()}
                className={`flex w-full flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center transition-colors ${
                  dragOver
                    ? "border-primary bg-primary/10"
                    : "border-border bg-muted hover:border-foreground/30"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void processImageFile(file);
                  }}
                />
                <div className="mb-2 grid size-10 place-items-center rounded-full bg-secondary text-muted-foreground">
                  <Upload size={18} strokeWidth={1.8} />
                </div>
                <p className="text-body-sm font-medium text-muted-foreground">
                  {privateStudio ? (
                    "拖入或粘贴图片，最大 5 MB"
                  ) : (
                    <Trans>Drag, drop, or paste an image</Trans>
                  )}
                </p>
                <span className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-label font-medium text-foreground">
                  {privateStudio ? "选择图片" : <Trans>Choose file</Trans>}
                </span>
              </button>
              {imageError && <FieldError role="alert">{imageError}</FieldError>}
            </TabsContent>
          </Tabs>

          <DialogFooter className="border-border sm:justify-end">
            {onGenerate ? (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => {
                  changeOpen(false);
                  onGenerate();
                }}
              >
                <Sparkles size={14} />
                <Trans>Generate</Trans>
              </Button>
            ) : null}
            <Button variant="secondary" size="sm" type="button" onClick={() => changeOpen(false)}>
              <Check size={14} />
              {privateStudio ? "完成" : <Trans>Done</Trans>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
