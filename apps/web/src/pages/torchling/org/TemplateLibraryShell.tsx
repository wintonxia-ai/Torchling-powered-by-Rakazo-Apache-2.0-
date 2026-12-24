import { useTimeout } from "@rakazo/chat-ui/hooks";
import {
  Badge,
  Button,
  Card,
  FieldGroup,
  FieldLabel,
  Input,
  SectionHeading,
  Textarea,
} from "@rakazo/ui-web";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Boxes,
  BriefcaseBusiness,
  ChevronRight,
  CopyPlus,
  Network,
  Plus,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Notice } from "../../../components/Notice";
import { TorchlingModal } from "../../../components/TorchlingModal";
import { ApplyTemplate, Seats, verbs } from "./ApplyTemplate";
import { CurrentNorm } from "./CurrentNorm";
import { DesignHistory, SpecIndex, StandardManager } from "./LibraryHistory";
import { NormCustomizer } from "./NormCustomizer";
import { NormReviewNotice, PublicTemplateDetail } from "./PublicTemplateDetail";
import type { Design, Family, Payload, Preview, Template } from "./studio";
import {
  families,
  lockedRef,
  previewTemplate,
  saveTemplate,
  studio,
  useLibrary,
  useStudio,
} from "./studio";

type DraftField = { key: string; label: string; value: string; max: number; list?: boolean };
function editableFields(p: Payload): DraftField[] {
  if ("portrait" in p)
    return [
      { key: "portrait", label: "工作画像", max: 16000, value: p.portrait },
      { key: "tag", label: "风格标签", max: 400, value: p.tag },
      { key: "communication", label: "沟通方式", max: 400, value: p.communication },
      { key: "strength", label: "擅长", max: 400, value: p.strength },
      { key: "avoid", label: "忌讳", max: 400, value: p.avoid },
    ];
  if ("title" in p)
    return [
      { key: "scope", label: "适用范围", max: 500, value: p.scope },
      { key: "content", label: "规范正文", max: 32000, value: p.content },
    ];
  if ("charter" in p)
    return [
      { key: "purpose", label: "组织定位", max: 400, value: p.purpose },
      { key: "charter", label: "组织纲领", max: 4000, value: p.charter },
    ];
  return [
    { key: "positioning", label: "岗位定位", max: 400, value: p.positioning },
    {
      key: "responsibilities",
      label: "核心职责",
      max: 1500,
      value: p.responsibilities.join("\n"),
      list: true,
    },
    {
      key: "boundaries",
      label: "边界与禁区",
      max: 4000,
      value: p.boundaries.join("\n"),
      list: true,
    },
    {
      key: "acceptanceCriteria",
      label: "交付与验收标准",
      max: 1500,
      value: p.acceptanceCriteria.join("\n"),
      list: true,
    },
    { key: "supplement", label: "负责人补充口径", max: 2000, value: p.supplement },
  ];
}
function NormDraftNotice({
  item,
  content,
  scope,
}: {
  item: Template;
  content: string;
  scope: string;
}) {
  const { home, uid } = useStudio();
  const [ready, setReady] = useState(false);
  useTimeout(() => setReady(true), ready ? null : 350);
  const result = useQuery({
    queryKey: ["org-studio", uid, home, "norm-preview", item.digest, content, scope],
    enabled: ready,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      studio<Preview>(
        home,
        {
          action: "previewV2",
          ref: lockedRef(item),
          target: { type: "copy", edits: { scope, content } },
        },
        signal,
      ),
  });
  if (result.isError) return <Notice tone="error">{result.error.message}</Notice>;
  return <NormReviewNotice matched={result.data?.preview.reviewRuleMatched} />;
}

const symbols = {
  norms: BookOpen,
  "bot-templates": Boxes,
  "role-templates": BriefcaseBusiness,
  "ai-org-templates": Network,
};
const labels = {
  norms: ["规范正文", "适用范围"],
  "bot-templates": ["基础人设", "技能建议"],
  "role-templates": ["岗位职责", "岗位边界"],
  "ai-org-templates": ["组织纲领", "交付要求"],
};
export function TemplateLibraryShell({ family }: { family: Family }) {
  const query = useLibrary(),
    { home, uid, admin } = useStudio();
  const cache = useQueryClient();
  const [params] = useSearchParams();
  const [search, filter] = useState("");
  const [selected, select] = useState<Template>();
  const [editing, edit] = useState<Design>();
  const [applying, apply] = useState<Template>();
  const [status, show] = useState("");
  const [copyName, rename] = useState("");
  const [draft, changeDraft] = useState<DraftField[]>([]);
  const lastCopy = useRef<{ key: string; id: string } | undefined>(undefined);
  const [chooseBase, setChooseBase] = useState(false);
  const [compare, toggle] = useState(false);
  const copy = useMutation({
    mutationFn: async (t: Template) => {
      const edits = Object.fromEntries(
        draft.map((f) => [
          f.key,
          f.list
            ? f.value
                .split("\n")
                .map((v) => v.trim())
                .filter(Boolean)
            : f.value,
        ]),
      );
      const target = { type: "copy", name: copyName.trim() || t.design.name, edits };
      const key = JSON.stringify([home, uid, t.digest, target]);
      if (lastCopy.current?.key !== key) lastCopy.current = { key, id: crypto.randomUUID() };
      const id = lastCopy.current.id;
      const check = await previewTemplate(home, t, target);
      return saveTemplate<{ revision: number }>(
        home,
        t,
        target,
        id,
        check.previewDigest,
        t.kind === "platform" ? "deriveV2" : "saveV2",
      );
    },
    onSuccess: async (saved) => {
      await cache.invalidateQueries({ queryKey: ["org-studio", uid, home, "catalog"] });
      open();
      show(`已保存企业版本 v${saved.revision}`);
    },
  });
  const canEdit = admin && query.data?.editable === true;
  const norm =
    canEdit && !selected?.archived && selected?.payload && "title" in selected.payload
      ? selected.payload
      : undefined;
  const content = norm && draft.find((f) => f.key === "content")?.value;
  const scope = norm && (draft.find((f) => f.key === "scope")?.value.trim() || norm.scope);
  const changed = norm && content !== norm.content;
  const available = query.data?.platform ?? [];
  const platform = available.filter((t) => t.family === family && t.payload);
  const primary = platform.filter((t) => !t.pack);
  const packs = [...new Set(platform.flatMap((t) => (t.pack ? [t.pack] : [])))];
  // A saved legacy organization may reuse its own seats without loading retired templates.
  const seatOptions = Array.from(
    new Map(selected?.design.members.map((m) => [m.template, m.name])),
    ([id, name]) => ({ id, design: { name } }),
  );
  const owned = (query.data?.items ?? []).filter((t) => t.family === family);
  const Icon = symbols[family];
  const personaId = params.get("persona");
  useEffect(() => {
    if (canEdit && personaId && family === "bot-templates" && query.data?.platform) {
      const found = query.data.platform.find(
        (t) => t.family === family && t.id === personaId && t.payload,
      );
      if (found) apply(found);
    }
  }, [canEdit, family, personaId, query.data?.platform]);
  const matches = (t: Template) =>
    [t.design.name, t.design.notes, t.design.body].some((v) =>
      v.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    );
  const mutation = useMutation({
    mutationFn: async (op: object) => studio<{ id: string; revision: number }>(home, op),
    onSuccess: async (saved) => {
      await cache.invalidateQueries({ queryKey: ["org-studio", uid, home, "catalog"] });
      show(`已保存企业版本 v${saved.revision}`);
      edit(undefined);
      select(undefined);
      filter("");
    },
  });
  function open(t?: Template) {
    mutation.reset();
    copy.reset();
    rename(t?.design.name ?? "");
    changeDraft(t?.payload ? editableFields(t.payload) : []);
    lastCopy.current = undefined;
    show("");
    select(t);
    edit(undefined);
  }
  function newDesign() {
    open();
    if (family !== "norms") {
      setChooseBase(true);
      return;
    }
    edit({
      name: "",
      body: "",
      notes: "",
      base: "custom",
      members: [],
    });
  }
  const creating = editing && !selected;
  const creationTitle =
    family === "norms"
      ? "新建企业规范"
      : family === "role-templates"
        ? "新建自有岗位模板"
        : `新建自有 ${families[family]}`;
  const baseButton = (t: Template) => (
    <Button
      variant="outline"
      key={t.id}
      disabled={!query.data?.writes}
      onClick={() => {
        setChooseBase(false);
        open(t);
        rename(t.design.name + " · 企业版");
      }}
    >
      {t.design.name}
    </Button>
  );
  const ownedSelection = owned.some((t) => t.id === selected?.id);
  const button = (t: Template, isOwn: boolean, inModal = false) => (
    <div className="mt-auto flex flex-wrap gap-2">
      {canEdit && t.payload && !t.archived && (
        <Button
          variant={inModal ? "default" : "secondary"}
          size={inModal ? "default" : "sm"}
          disabled={copy.isPending || !query.data?.writes}
          onClick={() => (inModal ? copy.mutate(t) : open(t))}
        >
          {isOwn ? "另存新版本" : inModal ? "引用到本企业" : "预览并引用"}
        </Button>
      )}
      {canEdit &&
        !t.payload &&
        (isOwn ? (
          <Button
            variant="outline"
            size="sm"
            disabled={t.archived}
            onClick={() => {
              open(t);
              edit(t.design);
            }}
          >
            编辑设计
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={mutation.isPending}
            onClick={() =>
              inModal
                ? mutation.mutate({ action: "derive", family, source: t.id, version: t.revision })
                : open(t)
            }
          >
            <CopyPlus />
            {inModal ? "引用到本企业" : "预览并引用"}
          </Button>
        ))}
      {canEdit && !(inModal && t.payload) && !t.archived && (
        <Button
          size="sm"
          variant={inModal ? "default" : "outline"}
          onClick={() => {
            open();
            apply(t);
          }}
        >
          {family === "bot-templates" && t.payload ? "用此风格创建" : verbs[family]}
        </Button>
      )}
    </div>
  );
  function section(title: string, items: Template[], own: boolean, collapsed = false) {
    const shown = items.filter(matches);
    if (collapsed && !shown.length) return null;
    const heading = (
      <div className="flex items-center gap-2">
        <SectionHeading variant="title">{title}</SectionHeading>
        <Badge variant="outline">{shown.length}</Badge>
      </div>
    );
    const cards = (
      <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {shown.map((t) => (
          <Card
            key={t.id}
            className="group flex h-full min-w-0 flex-col gap-4 p-5 wrap-anywhere transition-colors hover:border-foreground/30"
          >
            <Button
              variant="ghost"
              size="lg"
              className="min-w-0 justify-start px-0"
              onClick={() => open(t)}
              aria-label={`预览 ${t.design.name}`}
            >
              <Icon />
              <span className="line-clamp-2 min-w-0 text-start text-body-sm leading-tight font-medium whitespace-normal">
                {t.design.name}
              </span>
              <ChevronRight className="ms-auto shrink-0 text-muted-foreground" />
            </Button>
            <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
              <Badge variant="outline">{t.archived ? "已归档" : `v${t.revision}`}</Badge>
              {t.origin
                ? `源自 ${t.origin.name} v${t.origin.version}`
                : own
                  ? "企业自有"
                  : "平台公共"}
              {t.design.members.length > 0 && <span>{t.design.members.length} 台 Bot</span>}
            </div>
            <p className="line-clamp-3 whitespace-pre-line text-body-sm leading-relaxed text-muted-foreground">
              {t.payload && "portrait" in t.payload
                ? `${t.payload.tag} ${t.payload.portrait}`
                : t.design.body}
            </p>
            {button(t, own)}
          </Card>
        ))}
      </div>
    );
    if (collapsed)
      return (
        <details open={!!search.trim()} key={title} className="space-y-3 border-t pt-3">
          <summary className="cursor-pointer text-body font-medium">
            {title} · {shown.length}
          </summary>
          {cards}
        </details>
      );
    return (
      <section className="space-y-3" aria-label={title}>
        {heading}
        {cards}
        {!shown.length && (
          <p className="rounded-xl border border-dashed p-5 text-body-sm text-muted-foreground">
            {search
              ? "未找到匹配的模板。"
              : canEdit
                ? "从平台模板引用，或新建自有模板。"
                : "企业尚未发布自有模板。"}
          </p>
        )}
      </section>
    );
  }
  function patch(values: Partial<Design>) {
    if (editing) edit({ ...editing, ...values });
  }
  if (query.isError) return <Notice tone="error">{query.error.message}</Notice>;
  if (!query.data) return <p className="p-5">正在读取模板…</p>;
  return (
    <main className="min-w-0 flex-1 space-y-7 overflow-y-auto p-5 md:p-7">
      <header className="flex flex-wrap items-center gap-3">
        <SectionHeading as="h2" variant="heading">
          {families[family]}
        </SectionHeading>
        <Input
          className="ms-auto max-w-xs"
          value={search}
          onChange={(e) => filter(e.target.value)}
          placeholder="搜索名称、正文或用途"
          aria-label="搜索模板"
        />
        {family === "norms" && <CurrentNorm />}
        {family === "norms" && <NormCustomizer />}
        {canEdit ? (
          <Button onClick={newDesign} disabled={family !== "norms" && !query.data.writes}>
            <Plus />
            新建自有模板
          </Button>
        ) : (
          <Badge variant="outline">只读浏览</Badge>
        )}
      </header>
      {status && (
        <div role="status" className="rounded-xl bg-muted p-3 text-body-sm">
          {status}
        </div>
      )}
      {mutation.isError && !editing && !selected && (
        <Notice tone="error">{mutation.error.message}</Notice>
      )}
      {family === "norms" && (
        <div className="grid items-stretch gap-4 xl:grid-cols-2">
          <StandardManager />
          <SpecIndex />
        </div>
      )}
      {family === "bot-templates" && platform[0]?.payload && (
        <div className="space-y-3">
          <p>工作风格只设置工作习惯，岗位与权限另行配置。</p>
          <Button variant="secondary" onClick={() => toggle(!compare)}>
            {compare ? "收起比较" : "比较工作方式"}
          </Button>
          {compare && (
            <div className="grid gap-5 md:grid-cols-2">
              {platform.map((t) => (
                <section key={t.id}>
                  <strong>{t.design.name}</strong>
                  <PublicTemplateDetail payload={t.payload!} />
                </section>
              ))}
            </div>
          )}
        </div>
      )}
      {query.data.edition === "TL-PUBLIC-2" && !query.data.writes && (
        <p className="text-muted-foreground">新版模板只读预览。已有企业版本和任职保持不变。</p>
      )}
      {section("平台公共模板库", primary, false)}
      {packs.map((pack) =>
        section(
          pack,
          platform.filter((t) => t.pack === pack),
          false,
          true,
        ),
      )}
      {section("本企业自有设计", owned, true)}
      {chooseBase && canEdit && (
        <TorchlingModal title={creationTitle} onClose={() => setChooseBase(false)}>
          <FieldGroup>
            <FieldLabel>选择基础模板</FieldLabel>
            {primary.map(baseButton)}
            {packs.map((pack) => (
              <details key={pack} className="space-y-2 border-t pt-3">
                <summary className="cursor-pointer text-body-sm font-medium">{pack}</summary>
                <div className="grid gap-2">
                  {platform.filter((t) => t.pack === pack).map(baseButton)}
                </div>
              </details>
            ))}
          </FieldGroup>
        </TorchlingModal>
      )}
      <TorchlingModal
        open={!!selected || !!editing}
        title={creating ? creationTitle : editing ? "编辑设计" : selected?.design.name}
        icon={<Icon />}
        busy={mutation.isPending || copy.isPending}
        onClose={() => open()}
        footer={
          editing && canEdit ? (
            <>
              <Button variant="outline" disabled={mutation.isPending} onClick={() => open()}>
                取消
              </Button>
              <Button
                disabled={
                  mutation.isPending ||
                  !editing.body.trim() ||
                  !editing.name.trim() ||
                  !editing.notes.trim() ||
                  !editing.base ||
                  editing.members.some((m) => !m.name.trim() || !m.template)
                }
                onClick={() =>
                  mutation.mutate({
                    action: "save",
                    family,
                    id: selected?.id,
                    revision: selected?.revision ?? 0,
                    design: editing,
                  })
                }
              >
                {creating ? (family === "norms" ? "保存为企业草案" : "创建自有模板") : "保存版本"}
              </Button>
            </>
          ) : selected ? (
            <>
              <Button
                variant="outline"
                disabled={mutation.isPending || copy.isPending}
                onClick={() => open()}
              >
                取消
              </Button>
              {button(selected, ownedSelection, true)}
            </>
          ) : null
        }
      >
        {editing && canEdit ? (
          <FieldGroup>
            <FieldLabel htmlFor="design-name">
              {family === "norms" ? "规范名称" : "模板名称"}
            </FieldLabel>
            <Input
              id="design-name"
              placeholder={family === "norms" ? "输入规范名称" : "输入模板名称"}
              maxLength={family === "ai-org-templates" ? 60 : 80}
              value={editing.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
            <FieldLabel htmlFor="design-body">{labels[family][0]}</FieldLabel>
            <Textarea
              id="design-body"
              className="min-h-44"
              placeholder={family === "norms" ? "写明适用场景、执行要求和例外处理" : undefined}
              rows={9}
              maxLength={
                family === "role-templates"
                  ? 1500
                  : family === "ai-org-templates"
                    ? 4000
                    : family === "norms"
                      ? 32000
                      : 16000
              }
              value={editing.body}
              onChange={(e) => patch({ body: e.target.value })}
            />
            <FieldLabel htmlFor="design-notes">{labels[family][1]}</FieldLabel>
            <Textarea
              id="design-notes"
              placeholder={family === "norms" ? "例如，全体同事与 Bot" : undefined}
              rows={3}
              maxLength={family === "norms" ? 500 : 4000}
              value={editing.notes}
              onChange={(e) => patch({ notes: e.target.value })}
            />
            {family === "ai-org-templates" && (
              <Seats
                value={editing.members}
                change={(members) => patch({ members })}
                options={seatOptions}
              />
            )}
          </FieldGroup>
        ) : (
          selected && (
            <>
              <p className="text-body-sm text-muted-foreground">
                v{selected.revision} ·{" "}
                {selected.origin
                  ? `源自 ${selected.origin.name} v${selected.origin.version}`
                  : families[family]}
              </p>
              {selected.payload ? (
                <>
                  <PublicTemplateDetail
                    payload={selected.payload}
                    reviewRuleMatched={changed ? undefined : selected.reviewRuleMatched}
                  />
                  {canEdit && !selected.archived && (
                    <>
                      <FieldLabel htmlFor="copy-name">企业副本名称</FieldLabel>
                      <Input
                        id="copy-name"
                        value={copyName}
                        maxLength={family === "ai-org-templates" ? 60 : 80}
                        onChange={(e) => rename(e.target.value)}
                      />
                      <details className="space-y-3">
                        <summary className="cursor-pointer text-body-sm font-medium">
                          编辑企业副本内容
                        </summary>
                        <p className="text-body-sm text-muted-foreground">
                          仅更改本企业版本。岗位技能按实际装备读取，引用的席位和节点保持原版。
                        </p>
                        {draft.map((field) => (
                          <div key={field.key} className="space-y-1">
                            <FieldLabel>
                              {field.label}
                              {field.list ? "（每行一项）" : ""}
                            </FieldLabel>
                            <Textarea
                              rows={field.value.length > 200 ? 6 : 3}
                              aria-label={field.label}
                              maxLength={field.max}
                              value={field.value}
                              onChange={(e) =>
                                changeDraft(
                                  draft.map((f) =>
                                    f.key === field.key ? { ...f, value: e.target.value } : f,
                                  ),
                                )
                              }
                            />
                          </div>
                        ))}
                      </details>
                      {changed && content?.trim() && scope && (
                        <NormDraftNotice
                          key={JSON.stringify([scope, content])}
                          item={selected}
                          content={content}
                          scope={scope}
                        />
                      )}
                    </>
                  )}
                  {copy.error && <Notice tone="error">{copy.error.message}</Notice>}
                </>
              ) : (
                <>
                  <strong>{labels[family][0]}</strong>
                  <p className="whitespace-pre-wrap break-words text-body leading-relaxed">
                    {selected.design.body}
                  </p>
                  <strong>{labels[family][1]}</strong>
                  <p className="whitespace-pre-wrap break-words text-body-sm">
                    {selected.design.notes}
                  </p>
                  {selected.design.members.map((m, i) => (
                    <div key={m.template + String(i)} className="rounded-xl bg-muted p-3">
                      {i === 0 ? "负责人" : "成员"}　{m.name}　
                    </div>
                  ))}
                </>
              )}
              {ownedSelection && <DesignHistory key={selected.id} item={selected} />}
              {ownedSelection && canEdit && (
                <Button
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() =>
                    mutation.mutate({
                      action: "archive",
                      family,
                      id: selected.id,
                      revision: selected.revision,
                      archived: !selected.archived,
                    })
                  }
                >
                  {selected.archived ? "重新启用" : "归档停用"}
                </Button>
              )}
            </>
          )
        )}
        {mutation.isError && <Notice tone="error">{mutation.error.message}</Notice>}
      </TorchlingModal>
      {canEdit && applying && (
        <ApplyTemplate
          item={applying}
          initialBot={params.get("capability-bot") ?? undefined}
          onClose={() => apply(undefined)}
        />
      )}
    </main>
  );
}
