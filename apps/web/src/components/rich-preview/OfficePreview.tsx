import { SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { MarkdownPreview } from "./MarkdownPreview";
import type { OfficeArchive } from "./office";
import { archive, attr, child, content, nodes, table } from "./office";
import { PptxPreviewPane, slides } from "./PptxPreviewPane";
import type { PageProps } from "./RichFilePreviewModal";

function paragraphs(doc: OfficeArchive) {
  const file = "word/document.xml",
    body = child(doc.xml(file), "body"),
    links = doc.rels(file);
  if (!body) throw Error("无法读取正文");
  let number = 0;
  return Array.from(body.children).map((el, k) => {
    if (el.localName === "tbl")
      return (
        <table key={k} className="my-4 w-full text-body-sm">
          {table(el).map((row, i) => (
            <tbody key={i}>
              <tr className={i ? "" : "bg-muted font-semibold"}>
                {row.map((t, j) => (
                  <td key={j} className="border px-3 py-2">
                    {t}
                  </td>
                ))}
              </tr>
            </tbody>
          ))}
        </table>
      );
    const style = attr(child(el, "pStyle"), "w:val");
    const list = child(el, "numPr") || style.startsWith("List");
    const runs: ReactNode[] = [];
    for (const run of nodes(el, "r")) {
      const images = nodes(run, "blip").map((blip) =>
        doc.picture(links.get(attr(blip, "r:embed"))?.path),
      );
      const text = content(run);
      if (text)
        runs.push(
          <span
            key={runs.length}
            className={
              (child(run, "b") ? "font-semibold " : "") + (child(run, "i") ? "italic" : "")
            }
          >
            {text}
          </span>,
        );
      for (const url of images)
        if (url)
          runs.push(
            <img
              key={runs.length}
              className="my-3 max-h-72 max-w-full rounded-lg object-contain"
              src={url}
              alt="文档插图"
            />,
          );
      if (child(run, "br")) runs.push(<br key={runs.length} />);
    }
    if (!list) number = 0;
    if (/^(Title|标题)$/i.test(style))
      return (
        <SectionHeading
          as="h2"
          variant="heading"
          key={k}
          className="mb-5 text-center text-display font-bold"
        >
          {runs}
        </SectionHeading>
      );
    if (/^(Heading|标题)/i.test(style))
      return (
        <SectionHeading
          as="h2"
          variant="heading"
          key={k}
          className="mt-6 mb-2 text-heading2 font-semibold"
        >
          {runs}
        </SectionHeading>
      );
    return (
      <p key={k} className={list ? "my-1 pl-6" : "my-2"}>
        {list ? (style.includes("Bullet") ? "• " : ++number + ". ") : ""}
        {runs}
      </p>
    );
  });
}
export default function OfficePreview({
  type,
  blob,
  go,
  page,
  count,
  zoom,
}: PageProps & { type: string }) {
  const [result, set] = useState<{ deck?: ReturnType<typeof slides>; body?: ReactNode }>();
  useEffect(() => {
    let alive = true,
      doc: OfficeArchive | undefined;
    async function parse() {
      if (type === "md" || type === "txt" || type === "json") {
        const text = await blob.slice(0, 2000000).text();
        if (alive)
          set({
            body: (
              <>
                {type === "md" ? <MarkdownPreview text={text} /> : text}
                {blob.size > 2000000 && <p>内容较长，请下载查看全文。</p>}
              </>
            ),
          });
        return;
      }
      const bytes = await blob.arrayBuffer();
      if (!alive) return;
      doc = archive(bytes);
      if (type === "pptx") {
        const deck = slides(doc);
        count(deck.length);
        set({ deck });
      } else set({ body: paragraphs(doc) });
    }
    void parse().catch(() => {
      if (alive) set({ body: "无法安全解析此文件，请下载原件。" });
    });
    return () => {
      alive = false;
      doc?.dispose();
    };
  }, [blob, count, type]);
  if (!result) return <p className="m-auto">正在本机排版…</p>;
  if (result.deck) return <PptxPreviewPane slides={result.deck} go={go} page={page} zoom={zoom} />;
  return (
    <div className="h-full overflow-auto p-5">
      <article
        className="mx-auto min-h-full w-[min(48rem,100%)] rounded-md border bg-background p-6 text-body leading-relaxed whitespace-pre-wrap wrap-anywhere shadow-sm sm:p-12"
        style={{ zoom }}
      >
        {result.body}
      </article>
    </div>
  );
}
