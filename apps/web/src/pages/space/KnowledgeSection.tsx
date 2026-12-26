import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { useLinkPrompt } from "@rakazo/chat-ui/web";
import type {
  AgentSkill,
  AgentSkillCatalogEntry,
  MemoryDocument,
  SkillBusinessTag,
  SkillDisplayLane,
} from "@rakazo/contracts";
import {
  classifySkillDisplay,
  isDeletableMemoryDocument,
  isEmptyBotMemory,
  MEMORY_DOCUMENT_MAX_BYTES,
  MEMORY_SEARCH_DEFAULT_LIMIT,
} from "@rakazo/contracts";
import type { ParsedSkillMd } from "@rakazo/core";
import {
  activeOrganizationForSpace,
  buildSkillMd,
  canShareWithOrganization,
  parseSkillMd,
  skillReferenceNames,
} from "@rakazo/core";
import { fetchFresh, writeSaved } from "@rakazo/core/query";
import { catalogText } from "@rakazo/i18n/plugin-catalog";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  SectionHeading,
  Skeleton,
  Textarea,
} from "@rakazo/ui-web";
import { Tooltip, TooltipContent, TooltipTrigger } from "@rakazo/ui-web/components/ui/tooltip";
import { skipToken, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus } from "lucide-react";
import type { ChangeEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { NativeSkillTraining } from "../../components/integrations/native-skill-training";
import {
  AvailabilityControl,
  reachesOtherSpaces,
  useOwnSpaces,
} from "../../components/integrations/space-availability";
import { Notice } from "../../components/Notice";
import { downloadArtifactBytes } from "../../lib/pages/artifact-open";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { SpaceRpcProvider, useSpaceRpc } from "../../lib/query/space-rpc";
import { errorText } from "../../lib/query/user-error";
import { useOrganizations } from "../../lib/spaces/organizations";
import { useEventListener } from "../../lib/use-event-listener";
import { SkillCard, SkillSourceBadge } from "./skill-card";

const NO_DOCS: MemoryDocument[] = [];
const NO_SKILLS: AgentSkillCatalogEntry[] = [];

const fieldClass = "mt-2 w-full font-mono text-body-sm leading-relaxed";

/**
 * Bot memory. Skills belong to the person in a space, not to one bot, so they live in
 * the Skills dialog; memory shared across bots lives in the Memory settings overlay.
 */
export function KnowledgeSection({ botId, profile = false }: { botId: string; profile?: boolean }) {
  return (
    <MemoryDocumentList
      key={botId}
      input={{ botId, scope: "bot" }}
      testId="bot-knowledge-memory"
      profile={profile}
      compact
    />
  );
}

/**
 * Each Space's shared memory documents, in Settings › Memory. Notes are Space content, so every
 * Space keeps its own, under its name when there is more than one.
 */
export function SharedNotesSettings() {
  const spaces = useOwnSpaces();
  if (spaces.length === 0) return null;
  return (
    <section className="space-y-3" data-testid="space-memory-documents">
      <div>
        <SectionHeading variant="heading">
          <Trans>Shared notes</Trans>
        </SectionHeading>
        <p className="mt-1 text-body-sm text-muted-foreground">
          <Trans>Every bot in a space reads its notes and keeps them up to date.</Trans>
        </p>
      </div>
      {spaces.map((space) => (
        <SpaceRpcProvider key={space.id} spaceId={space.id}>
          <div className="space-y-2" data-testid={`space-memory-${space.id}`}>
            {spaces.length > 1 ? (
              <SectionHeading variant="label">{space.name}</SectionHeading>
            ) : null}
            <MemoryDocumentList input={{ scope: "user" }} testId="space-memory-list" />
          </div>
        </SpaceRpcProvider>
      ))}
    </section>
  );
}

type MemoryChange = {
  kind: "save" | "remove" | "download";
  doc: Pick<MemoryDocument, "id" | "path">;
};

function isConflict(error: unknown): boolean {
  return error instanceof ORPCError && error.code === "CONFLICT";
}

type DisplayMemoryDocument = Pick<
  MemoryDocument,
  "id" | "scope" | "botId" | "path" | "revision" | "updatedAt"
> & { content?: string; snippet?: string };

function readTextFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsText(file);
  });
}

function importMarkdownPath(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, "");
  const cleaned = stem
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5./-]/g, "-")
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== "." && segment !== "..")
    .join("/")
    .slice(0, 110);
  return `${cleaned || "imported"}.md`;
}

export function MemoryDocumentList({
  input,
  testId,
  compact = false,
  profile = false,
}: {
  input: { botId?: string; scope: "bot" | "user" };
  testId: string;
  compact?: boolean;
  profile?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.memory.list.queryOptions({ input });
  // Bots write memory as they run, so every open refreshes behind the cached list.
  const listQuery = useQuery({ ...list, refetchOnMount: "always" });
  const docs = listQuery.data ?? NO_DOCS;
  const loading = listQuery.isPending;
  const budgetInput = input.scope === "bot" && input.botId ? { botId: input.botId } : null;
  const budgetOptions = budgetInput
    ? queries.memory.budget.queryOptions({ input: budgetInput })
    : null;
  const budgetQuery = useQuery(
    budgetOptions ?? { queryKey: ["memory-budget", "none"], queryFn: skipToken },
  );
  const budget = budgetInput && budgetQuery.data ? budgetQuery.data : null;
  const bytesLeftOut = budget
    ? budget.omitted.reduce((sum, entry) => sum + entry.totalBytes, 0) +
      budget.documents.reduce((sum, entry) => sum + entry.totalBytes - entry.includedBytes, 0)
    : 0;
  const kb = Math.ceil(bytesLeftOut / 1024);
  const [showAll, setShowAll] = useState(false);
  // Once shown, memory stays visible while the panel is open, even if emptied.
  const [memoryShown, setMemoryShown] = useState(false);
  const memoryVisible = memoryShown || docs.some((doc) => !isEmptyBotMemory(doc));
  if (memoryVisible && !memoryShown) setMemoryShown(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loadedRevision, setLoadedRevision] = useState<number | undefined>();
  const [conflicted, setConflicted] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const searchText = searchInput.trim();
  const [docDialogOpen, setDocDialogOpen] = useState(false);
  const [docPath, setDocPath] = useState("");
  const [docContent, setDocContent] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const docFormId = useId();
  const screenRpc = useSpaceRpc();
  const searchQuery = useInfiniteQuery({
    queryKey: ["memory-search", ...list.queryKey, input.scope, input.botId ?? null, searchText],
    queryFn: ({ pageParam, signal }) =>
      screenRpc.memory.search(
        {
          query: searchText,
          scope: input.scope,
          ...(input.botId ? { botId: input.botId } : {}),
          limit: MEMORY_SEARCH_DEFAULT_LIMIT,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: searchText.length > 0,
    retry: false,
    gcTime: 0,
  });
  const create = useSave<{ path: string; content: string }, MemoryDocument>({
    save: ({ path, content }, rpc) =>
      rpc.memory.create({
        scope: input.scope,
        ...(input.botId ? { botId: input.botId } : {}),
        path: path.trim(),
        content,
      }),
    stale: [
      list.queryKey,
      ["memory-search", ...list.queryKey],
      ...(budgetOptions ? [budgetOptions.queryKey] : []),
    ],
    failed: t`Could not create document`,
    onSaved: async (created) => {
      await setDocs((current) => [
        ...current.filter((entry) => entry.id !== created.id && entry.path !== created.path),
        created,
      ]);
      setDocDialogOpen(false);
      setDocPath("");
      setDocContent("");
      setImportError(null);
      openDoc(created);
    },
  });
  const change = useSave({
    save: async ({ kind, doc }: MemoryChange, rpc) => {
      if (kind === "download") {
        const latest = (await fetchFresh(queryClient, list)).find((entry) => entry.id === doc.id);
        if (!latest) throw new Error("Document unavailable");
        downloadArtifactBytes(
          latest.path.split("/").at(-1) ?? latest.path,
          "text/markdown",
          new TextEncoder().encode(latest.content),
        );
        return;
      }
      if (kind === "remove") {
        await rpc.memory.remove({
          documentId: doc.id,
          ...(input.botId ? { botId: input.botId } : {}),
        });
        await setDocs((current) => current.filter((entry) => entry.id !== doc.id));
        return;
      }
      const updated = await rpc.memory.update({
        documentId: doc.id,
        ...(input.botId ? { botId: input.botId } : {}),
        content: draft,
        expectedRevision: loadedRevision,
      });
      await setDocs((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
    },
    stale: ({ kind }) =>
      kind === "download"
        ? []
        : [
            list.queryKey,
            ["memory-search", ...list.queryKey],
            ...(budgetOptions ? [budgetOptions.queryKey] : []),
          ],
    onSaved: (_saved, { kind }) => {
      if (kind !== "download") closeDoc();
    },
    onFailed: async (failure, { kind }) => {
      if (kind !== "save" || !isConflict(failure)) return;
      setConflicted(true);
      try {
        await fetchFresh(queryClient, list);
      } catch {
        // Keep the draft and conflict state even if refreshing fails.
      }
    },
  });
  const busy = change.pending;
  const actionError =
    change.error && !(change.input?.kind === "save" && isConflict(change.error))
      ? change.input?.kind === "remove"
        ? t`Could not remove`
        : change.input?.kind === "save"
          ? t`Could not save`
          : t`Could not load`
      : null;
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);

  /** What the save confirmed shows at once, even when the list cannot be read again. */
  function setDocs(update: (current: MemoryDocument[]) => MemoryDocument[]) {
    return writeSaved(queryClient, list.queryKey, (current) => update(current ?? []));
  }

  function openDoc(doc: MemoryDocument) {
    setLoadedRevision(doc.revision);
    setConflicted(false);
    setOpenId(doc.id);
    setDraft(doc.content);
    change.reset();
    setConfirmingDelete(false);
  }

  function closeDoc() {
    setOpenId(null);
    setConflicted(false);
    setConfirmingDelete(false);
  }

  function remove(doc: Pick<MemoryDocument, "id" | "path">) {
    if (confirmingDelete) change.run({ kind: "remove", doc });
    else setConfirmingDelete(true);
  }

  function openCreateDialog(path = "", content = "") {
    setDocPath(path);
    setDocContent(content);
    setImportError(null);
    create.reset();
    setDocDialogOpen(true);
  }

  async function importMarkdown(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > MEMORY_DOCUMENT_MAX_BYTES) {
      setImportError("Markdown 文件不能超过 200 KB。");
      return;
    }
    try {
      const content = await readTextFile(file);
      openCreateDialog(importMarkdownPath(file.name), content);
    } catch {
      setImportError("读取文件失败，请重试。");
    }
  }

  const localMatches = searchText
    ? docs.filter(
        (doc) =>
          doc.path.toLowerCase().includes(searchText.toLowerCase()) ||
          doc.content.toLowerCase().includes(searchText.toLowerCase()),
      )
    : docs;
  const searchHits = searchQuery.data?.pages.flatMap((page) => page.items);
  const displayedDocs: DisplayMemoryDocument[] = searchText ? (searchHits ?? localMatches) : docs;
  const openDocContent = openId ? docs.find((entry) => entry.id === openId)?.content : undefined;
  const shownDocs = compact && !showAll && !searchText ? displayedDocs.slice(0, 5) : displayedDocs;
  const toolbar = (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Input
        aria-label="搜索知识库"
        placeholder="搜索知识库…"
        value={searchInput}
        disabled={loading}
        onChange={(event) => setSearchInput(event.currentTarget.value)}
        className="w-56 max-w-full"
      />
      {searchInput ? (
        <Button variant="ghost" size="sm" type="button" onClick={() => setSearchInput("")}>
          清空搜索
        </Button>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        type="button"
        disabled={busy}
        onClick={() => openCreateDialog()}
      >
        新建文档
      </Button>
      <details className="basis-full">
        <summary className="cursor-pointer text-body-sm text-muted-foreground">
          从本机导入文档
        </summary>
        <p className="my-2 text-body-sm text-muted-foreground">
          选择不超过 200 KB 的 Markdown 或纯文本文件。预览并保存后，内容会加入知识库。
        </p>
        <input
          ref={importInputRef}
          type="file"
          accept=".md,.txt,text/markdown,text/plain"
          aria-label="导入 Markdown 文件"
          className="sr-only"
          onChange={(event) => void importMarkdown(event)}
        />
        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={busy}
          onClick={() => importInputRef.current?.click()}
        >
          导入 Markdown
        </Button>
      </details>
    </div>
  );
  const createDialog = (
    <Dialog
      open={docDialogOpen}
      onOpenChange={(open) => {
        if (!open && create.pending) return;
        if (!open) create.reset();
        setDocDialogOpen(open);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新建文档</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (create.pending || !docPath.trim() || !docContent.trim()) return;
            create.run({ path: docPath, content: docContent });
          }}
        >
          <div className="flex flex-col gap-3">
            <FieldLabel htmlFor={`${docFormId}-path`}>文档路径</FieldLabel>
            <Input
              id={`${docFormId}-path`}
              aria-label="文档路径"
              placeholder="notes/说明.md"
              value={docPath}
              disabled={create.pending}
              onChange={(event) => setDocPath(event.currentTarget.value)}
              required
            />
            <FieldLabel htmlFor={`${docFormId}-body`}>文档正文</FieldLabel>
            <Textarea
              id={`${docFormId}-body`}
              aria-label="文档正文"
              value={docContent}
              rows={10}
              disabled={create.pending}
              onChange={(event) => setDocContent(event.currentTarget.value)}
              className={fieldClass}
              required
            />
            {create.error ? (
              <Notice tone="error">{errorText(create.error, t`Could not create document`)}</Notice>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="secondary"
              type="button"
              disabled={create.pending}
              onClick={() => {
                create.reset();
                setDocDialogOpen(false);
              }}
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={create.pending || !docPath.trim() || !docContent.trim()}
            >
              保存文档
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
  const importErrorNotice = importError ? (
    <Notice tone="error" className="mb-2">
      {importError}
    </Notice>
  ) : null;

  if (compact && !memoryVisible && !error) {
    if (!profile) return null;
    return (
      <section className={compact && !profile ? "mt-6" : undefined}>
        {toolbar}
        {importErrorNotice}
        <p className="text-body-sm text-muted-foreground" role="status">
          {loading ? "正在读取记忆文档…" : "这个 Bot 还没有写下记忆。"}
        </p>
        {createDialog}
      </section>
    );
  }
  return (
    <section className={compact && !profile ? "mt-6" : undefined}>
      {compact && !profile ? (
        <SectionHeading variant="label" className="mb-2">
          <Trans>Memory</Trans>
        </SectionHeading>
      ) : null}
      {toolbar}
      {importErrorNotice}
      <div
        data-testid={testId}
        className={compact ? "rounded-xl bg-muted/50 p-4" : "rounded-xl bg-muted/50 px-4 py-1.5"}
      >
        {error ? <div className="pb-2 text-body-sm text-destructive">{error}</div> : null}
        {kb > 0 ? (
          <p className="pb-2 text-body-sm text-muted-foreground" data-testid="memory-budget-note">
            {t`About ${kb} KB of memory no longer reaches the bot.`}
          </p>
        ) : null}
        {conflicted ? (
          <div className="pb-2 text-body-sm text-destructive">
            <Trans>Document changed. Reopen to edit the latest version.</Trans>
          </div>
        ) : null}
        {loading ? <Skeleton className="h-10 w-full" /> : null}
        {!compact && !loading && docs.length === 0 && !error && !searchText ? (
          <div className="py-1 text-body-sm text-muted-foreground">
            <Trans>Nothing remembered yet</Trans>
          </div>
        ) : null}
        {searchText && searchQuery.isError ? (
          <div className="pb-2 text-body-sm text-muted-foreground">
            服务端检索失败，已按本地筛选显示。
          </div>
        ) : null}
        {searchText && !loading && shownDocs.length === 0 ? (
          <div className="py-1 text-body-sm text-muted-foreground">没有匹配的知识文档</div>
        ) : null}
        <div>
          {shownDocs.map((doc) => (
            <div key={doc.id} className="border-b border-border last:border-0">
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (openId === doc.id) {
                      closeDoc();
                      return;
                    }
                    const full = docs.find((entry) => entry.id === doc.id);
                    if (full) openDoc(full);
                  }}
                  className="-ms-2 h-auto min-w-0 flex-1 justify-start whitespace-normal px-2 py-2.5 text-start"
                >
                  <span
                    className="min-w-0 truncate text-body font-normal text-foreground"
                    dir="auto"
                  >
                    {displayKnowledgePath(doc.path)}
                  </span>
                  {searchText && doc.snippet ? (
                    <span className="mt-0.5 block line-clamp-2 text-label font-normal text-muted-foreground">
                      {doc.snippet}
                    </span>
                  ) : null}
                </Button>
                <Tooltip>
                  <TooltipTrigger
                    render={<Button variant="ghost" size="icon" />}
                    aria-label={t`Download`}
                    disabled={busy}
                    onClick={() => change.run({ kind: "download", doc })}
                  >
                    <Download className="size-4" />
                  </TooltipTrigger>
                  <TooltipContent>
                    <Trans>Download</Trans>
                  </TooltipContent>
                </Tooltip>
              </div>
              {openId === doc.id ? (
                <div className="pb-2">
                  <Textarea
                    aria-label={displayKnowledgePath(doc.path)}
                    disabled={busy}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    rows={Math.min(16, Math.max(4, draft.split("\n").length + 1))}
                    className={fieldClass}
                    dir="auto"
                  />
                  <div className="mt-2 flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={busy || conflicted || draft === (openDocContent ?? "")}
                      onClick={() => change.run({ kind: "save", doc })}
                    >
                      <Trans>Save</Trans>
                    </Button>
                    <Button
                      variant="ghost"
                      type="button"
                      disabled={busy}
                      onClick={closeDoc}
                      size="sm"
                    >
                      <Trans>Cancel</Trans>
                    </Button>
                    {isDeletableMemoryDocument(doc.path) ? (
                      <>
                        {confirmingDelete ? (
                          <span className="self-center text-label text-muted-foreground">
                            删除后不可恢复。
                          </span>
                        ) : null}
                        <Button
                          variant="ghost"
                          type="button"
                          disabled={busy}
                          onClick={() => remove(doc)}
                          size="sm"
                          className="ml-auto text-destructive"
                        >
                          {confirmingDelete ? <Trans>Confirm delete</Trans> : <Trans>Delete</Trans>}
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
        {searchText && searchQuery.hasNextPage ? (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground"
            disabled={searchQuery.isFetchingNextPage}
            onClick={() => void searchQuery.fetchNextPage()}
          >
            {searchQuery.isFetchingNextPage ? "正在继续检索…" : "继续检索"}
          </Button>
        ) : null}
        {compact && docs.length > 5 && !showAll && !searchText ? (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground"
            onClick={() => setShowAll(true)}
          >
            <Trans>Show more</Trans>
          </Button>
        ) : null}
      </div>
      {createDialog}
    </section>
  );
}

const emptySkill: ParsedSkillMd = { name: "", description: "", body: "", frontmatter: {} };

// The shared serializer requires both metadata fields. Incomplete drafts are previews only.
function skillPreview(fields: ParsedSkillMd) {
  if (fields.name.trim() && fields.description.trim()) return buildSkillMd(fields);
  if (Object.keys(fields.frontmatter).some((key) => key !== "name" && key !== "description"))
    return null;
  return `---\nname: ${JSON.stringify(fields.name)}\ndescription: ${JSON.stringify(fields.description)}\n---\n\n${fields.body}`;
}
const blankSource = skillPreview(emptySkill);

function SkillReader({ skill }: { skill: AgentSkill }) {
  const article = useRef<HTMLElement>(null);
  const prompt = useLinkPrompt(article);
  const parsed = parseSkillMd(skill.content);
  const body = "error" in parsed ? skill.content : parsed.body;
  return (
    <>
      <article
        ref={article}
        className="space-y-4 wrap-anywhere text-body leading-7 [&_li]:my-1 [&_ol]:list-decimal [&_ol]:ps-6 [&_ul]:list-disc [&_ul]:ps-6 [&_pre]:whitespace-pre-wrap [&_h2]:font-semibold [&_h3]:font-medium"
      >
        <Markdown
          skipHtml
          remarkPlugins={[remarkGfm]}
          urlTransform={(value, key) => {
            if (key !== "href" || !/^https?:\/\//i.test(value)) return;
            if (!URL.canParse(value)) return;
            const url = new URL(value);
            return !url.username && !url.password ? url.href : undefined;
          }}
          components={{
            a: ({ children, href }) =>
              href ? (
                <a
                  className="text-link underline underline-offset-4"
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {children}
                </a>
              ) : (
                children
              ),
            img: ({ alt }) => <>{alt}</>,
          }}
        >
          {skill.source === "user" ? body : catalogText(body)}
        </Markdown>
      </article>
      {prompt}
      <details className="mt-3 border-t pt-4 text-body-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          查看 SKILL.md 源码
        </summary>
        <pre
          className="mt-3 rounded-lg bg-muted/50 p-4 whitespace-pre-wrap wrap-anywhere"
          dir="auto"
        >
          {skill.content}
        </pre>
      </details>
    </>
  );
}

function SkillFields({
  fields,
  change,
  busy,
}: {
  fields: ParsedSkillMd;
  change: (value: ParsedSkillMd) => void;
  busy: boolean;
}) {
  const id = useId();
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>技能名称</FieldLabel>
        <Input
          id={`${id}-name`}
          disabled={busy}
          value={fields.name}
          maxLength={80}
          placeholder="例如，会议纪要整理"
          onChange={(e) => change({ ...fields, name: e.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-purpose`}>一句话用途</FieldLabel>
        <Input
          id={`${id}-purpose`}
          disabled={busy}
          value={fields.description}
          maxLength={2000}
          placeholder="例如，从会议记录中提取决定和待办事项"
          onChange={(e) => change({ ...fields, description: e.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-steps`}>执行步骤与注意事项</FieldLabel>
        <Textarea
          id={`${id}-steps`}
          disabled={busy}
          value={fields.body}
          rows={8}
          className="min-h-40 leading-relaxed"
          placeholder={
            "1. 核对会议主题和参会人。\n2. 逐项列出决定、负责人和期限。\n\n注意：未确认的信息标记为待核实。"
          }
          onChange={(e) => change({ ...fields, body: e.target.value })}
        />
      </Field>
    </FieldGroup>
  );
}

/** Your own skills in this space, plus the built-in ones; plugin skills are listed by plugin. */
export function AgentSkills({
  canCreate = true,
  search = "",
  actionSlot,
  onViewChange,
  sourceFilter,
  displayLane,
  displayTag,
  trainedIds,
  hideEmpty = false,
  onStatusChange,
}: {
  search?: string;
  canCreate?: boolean;
  actionSlot?: HTMLElement | null;
  onViewChange?: (viewing: boolean) => void;
  sourceFilter?: "builtin" | "user";
  displayLane?: SkillDisplayLane;
  displayTag?: SkillBusinessTag | "";
  trainedIds?: string[];
  hideEmpty?: boolean;
  onStatusChange?: (state: { count: number; loading: boolean }) => void;
} = {}) {
  const organizationList = useOrganizations();
  const canShare = canShareWithOrganization(activeOrganizationForSpace(organizationList));
  const organizationScopeId = useId();
  const [forOrganization, setForOrganization] = useState(false);

  const rpc = useSpaceRpc();
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  // The same list the composer offers as skill mentions, so a change here shows there at once.
  const list = queries.agentSkills.list.queryOptions();
  const listQuery = useQuery({
    ...list,
    refetchOnMount: "always",
    refetchInterval: trainedIds ? 6000 : false,
  });
  const skills = (listQuery.data ?? NO_SKILLS).filter(
    (skill) =>
      [...skillReferenceNames(skill), skill.description]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (!trainedIds || trainedIds.includes(skill.id)) &&
      (displayLane
        ? (() => {
            if (skill.source === "plugin") return false;
            const classified = classifySkillDisplay({
              id: skill.id,
              name: skill.name,
              source: skill.source,
              organization: skill.organization,
              sourceKind: trainedIds?.includes(skill.id) ? "trained" : undefined,
            });
            return (
              classified.lane === displayLane && (!displayTag || classified.tag === displayTag)
            );
          })()
        : sourceFilter
          ? skill.source === sourceFilter
          : skill.source !== "plugin"),
  );
  const loading = listQuery.isPending;
  const statusRef = useRef(onStatusChange);
  statusRef.current = onStatusChange;
  useEffect(() => {
    statusRef.current?.({ count: skills.length, loading });
  }, [skills.length, loading]);
  const [open, setOpen] = useState<AgentSkill | null>(null);
  const [creating, setCreating] = useState(false);
  const [fields, setFields] = useState(emptySkill);
  const [sourceMode, setSourceMode] = useState(false);
  const editorOpen = creating || Boolean(open);
  useEffect(() => {
    onViewChange?.(editorOpen);
  }, [onViewChange, editorOpen]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const selection = useRef(0);
  const spaceCount = useOwnSpaces().length;
  const dirty = creating
    ? Boolean(fields.name || fields.description || fields.body || (draft && draft !== blankSource))
    : draft !== open?.content;
  const ready =
    creating && !sourceMode
      ? Boolean(fields.name.trim() && fields.description.trim() && fields.body.trim())
      : Boolean(dirty && draft.trim());
  function toggleSource() {
    setError(null);
    if (!sourceMode) {
      const source = draft || skillPreview(fields);
      if (source === null) {
        setError("请先补全技能名称和用途，以保留源码中的其他配置。");
        return;
      }
      setDraft(source);
    } else if (!draft.trim() || draft === blankSource) {
      setFields(emptySkill);
      setDraft("");
    } else if (draft !== skillPreview(fields)) {
      const parsed = parseSkillMd(draft);
      if ("error" in parsed) {
        setError(parsed.error);
        return;
      }
      setFields(parsed);
    }
    setSourceMode(!sourceMode);
  }
  function leaveEditor() {
    if (busy) return;
    if (dirty && !window.confirm("技能内容尚未保存，确定放弃修改并返回技能列表？")) return;
    selection.current += 1;
    setOpen(null);
    setCreating(false);
    setConfirmingDelete(false);
    setError(null);
  }
  useEventListener(open || creating ? window : null, "keydown", (event) => {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      document.querySelector('[role="alertdialog"],[role="listbox"]')
    )
      return;
    event.preventDefault();
    leaveEditor();
  });

  async function refresh() {
    return fetchFresh(queryClient, list);
  }

  useEffect(
    () => () => {
      selection.current += 1;
    },
    [],
  );

  async function openSkill(entry: AgentSkillCatalogEntry) {
    if (busy) return;
    const current = ++selection.current;
    setCreating(false);
    setConfirmingDelete(false);
    setError(null);
    try {
      const skill = await rpc.agentSkills.get({ skillId: entry.id });
      // A slower response must not clobber a newer selection or a fresh draft.
      if (current !== selection.current) return;
      setOpen(skill);
      setDraft(skill.content);
    } catch {
      if (current !== selection.current) return;
      setError(t`Could not load skill`);
    }
  }

  async function save() {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        const content = draft || buildSkillMd(fields);
        if (sourceMode) {
          const parsed = parseSkillMd(content);
          if ("error" in parsed || !parsed.body.trim()) {
            setError("error" in parsed ? parsed.error : "请填写执行步骤与注意事项。");
            return;
          }
        }
        await rpc.agentSkills.create({
          content,
          ...(forOrganization ? { organization: true } : {}),
        });
      } else if (open) {
        await rpc.agentSkills.update({
          skillId: open.id,
          content: draft,
          ...(open.source === "user" ? { expectedUpdatedAt: open.updatedAt } : {}),
        });
      }
      setOpen(null);
      setCreating(false);
      setConfirmingDelete(false);
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not save skill`);
    } finally {
      setBusy(false);
    }
  }

  async function remove(skill: AgentSkill) {
    if (busy) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    const skillId = skill.id;
    setBusy(true);
    setError(null);
    try {
      await rpc.agentSkills.remove({ skillId });
      if (open?.id === skillId) {
        setOpen(null);
        setConfirmingDelete(false);
      }
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not delete skill`);
    } finally {
      setBusy(false);
    }
  }

  const renderAction = (button: React.ReactNode) =>
    actionSlot ? createPortal(button, actionSlot) : button;
  return (
    <div data-testid="bot-knowledge-skills">
      {error && (
        <Notice tone="error" className={editorOpen ? "mx-auto max-w-2xl" : "mb-2"}>
          {error}
        </Notice>
      )}
      {loading ? <Skeleton className="h-10 w-full" /> : null}
      {!hideEmpty && !loading && skills.length === 0 && !editorOpen && !error ? (
        <div className="px-2.5 py-1 text-body text-muted-foreground">
          <Trans>No skills yet</Trans>
        </div>
      ) : null}
      {!editorOpen ? (
        <div className="flex flex-wrap items-stretch gap-3 [&>*]:min-w-0 [&>*]:max-w-full [&>*]:grow [&>*]:basis-80">
          {skills.map((entry) => (
            <SkillCard
              key={entry.id}
              entry={entry}
              busy={busy}
              openSkill={openSkill}
              sourceKind={trainedIds?.includes(entry.id) ? "trained" : undefined}
            />
          ))}
        </div>
      ) : null}
      {editorOpen ? (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 py-3">
          {creating && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SectionHeading as="h2" variant="heading">
                  新建技能
                </SectionHeading>
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  aria-expanded={sourceMode}
                  disabled={busy}
                  onClick={toggleSource}
                >
                  {sourceMode ? "返回表单编辑" : "切换到 Markdown 源码编辑"}
                </Button>
              </div>
              {canShare || forOrganization ? (
                <Field orientation="horizontal">
                  <Checkbox
                    id={organizationScopeId}
                    checked={forOrganization}
                    onCheckedChange={setForOrganization}
                    disabled={busy}
                  />
                  <FieldLabel htmlFor={organizationScopeId}>
                    <Trans>Share with organization</Trans>
                  </FieldLabel>
                </Field>
              ) : null}
            </>
          )}
          {open ? (
            <div className="flex min-h-7 items-center gap-2">
              <div
                className="min-w-0 wrap-anywhere text-heading3 font-medium text-foreground"
                dir="auto"
              >
                {open.source === "user" ? open.name : catalogText(open.name)}
              </div>
              <SkillSourceBadge
                source={open.source}
                id={open.id}
                organization={open.organization}
                sourceKind={trainedIds?.includes(open.id) ? "trained" : undefined}
              />
              {open.source === "user" && !open.organization ? (
                <div className="ms-auto">
                  <AvailabilityControl
                    kind="skill"
                    id={open.id}
                    availability={open.availability}
                    onChanged={async () => {
                      // Another skill may have been opened while this was saving; leave it alone.
                      const opened = selection.current;
                      // Narrowed away from this space, the skill can no longer be read here.
                      const here = (await refresh()).some((entry) => entry.id === open.id);
                      if (selection.current !== opened) return;
                      if (!here) {
                        selection.current += 1;
                        setOpen(null);
                        return;
                      }
                      const fresh = await rpc.agentSkills.get({ skillId: open.id });
                      if (selection.current === opened) setOpen(fresh);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {import.meta.env.VITE_TORCHLING_ISOLATED_GOVERNANCE === "1" &&
            sourceFilter === "user" &&
            open &&
            !open.organization &&
            !open.readOnly && (
              <NativeSkillTraining key={open.id} skill={open.id} dirty={draft !== open.content} />
            )}
          {open?.readOnly ? (
            <SkillReader skill={open} />
          ) : creating && !sourceMode ? (
            <SkillFields
              busy={busy}
              fields={fields}
              change={(next) => {
                setFields(next);
                setDraft("");
                setError(null);
              }}
            />
          ) : (
            <Textarea
              aria-label="SKILL.md"
              disabled={busy}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                setError(null);
              }}
              rows={Math.min(20, Math.max(12, draft.split("\n").length + 1))}
              className={fieldClass}
              dir="auto"
            />
          )}
          <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 bg-background py-3">
            {creating && (
              <span className="me-auto text-body-sm text-muted-foreground">
                {forOrganization ? "保存并共享给组织" : "保存到「我的技能」"}
              </span>
            )}
            {!open?.readOnly ? (
              <Button type="button" disabled={busy || !ready} onClick={() => void save()}>
                <Trans>Save</Trans>
              </Button>
            ) : null}
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={leaveEditor}
              className="px-3 py-1.5 text-body-sm text-muted-foreground"
            >
              {import.meta.env.VITE_TORCHLING_V3 === "1" ? (
                open?.readOnly ? (
                  "返回技能列表"
                ) : (
                  "取消"
                )
              ) : open?.readOnly ? (
                <Trans>Close</Trans>
              ) : (
                <Trans>Cancel</Trans>
              )}
            </Button>
            {open && !open.readOnly ? (
              <Button
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => void remove(open)}
                className={`ms-auto px-3 py-1.5 text-body-sm ${
                  confirmingDelete ? "bg-destructive/10 text-destructive" : "text-destructive"
                }`}
              >
                {confirmingDelete ? (
                  reachesOtherSpaces(open.availability, spaceCount) ? (
                    <Trans>Remove from every space?</Trans>
                  ) : (
                    <Trans>Confirm delete</Trans>
                  )
                ) : (
                  <Trans>Delete</Trans>
                )}
              </Button>
            ) : null}
          </div>
        </div>
      ) : !canCreate ||
        ((sourceFilter === "builtin" ||
          displayLane === "official" ||
          displayLane === "enterprise") &&
          !actionSlot) ||
        trainedIds ? null : (
        renderAction(
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              selection.current += 1;
              setOpen(null);
              setForOrganization(false);
              setCreating(true);
              setConfirmingDelete(false);
              setDraft("");
              setSourceMode(false);
              setFields(emptySkill);
              setError(null);
            }}
            size="sm"
          >
            <Plus aria-hidden="true" className="size-4" />
            <Trans>New skill</Trans>
          </Button>,
        )
      )}
    </div>
  );
}

export function displayKnowledgePath(path: string) {
  if (!path.startsWith("Archived bots/")) return path;
  return path
    .replace(/^Archived bots\//, "已归档 Bot/")
    .replace(/\s*\([a-zA-Z0-9_-]{12,}\)(?=\/|$)/gu, "")
    .replace(/\bc[a-z0-9]{20,}\b/giu, "归档记录");
}
