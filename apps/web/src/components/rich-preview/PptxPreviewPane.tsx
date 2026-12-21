import type { OfficeArchive } from "./office";
import { attr, child, content, nodes, table } from "./office";

export function slides(doc: OfficeArchive) {
  const file = "ppt/presentation.xml",
    root = doc.xml(file),
    map = doc.rels(file),
    size = child(root, "sldSz");
  const width = Number(attr(size, "cx")) || 12192000,
    height = Number(attr(size, "cy")) || 6858000;
  const ids = nodes(root, "sldId");
  if (!ids.length || ids.length > 500) throw Error("页数异常");
  return ids.map((slide) => {
    const name = map.get(attr(slide, "r:id"))?.path;
    if (!name) throw Error("无法读取幻灯片");
    const xml = doc.xml(name),
      links = doc.rels(name);
    const notes = [...links.values()].find((x) => x.type.endsWith("/notesSlide"));
    const note = notes
      ? nodes(doc.xml(notes.path), "sp")
          .filter((el) => attr(child(el, "ph"), "type") === "body")
          .map(content)
          .join("\n")
      : "";
    const shapes = Array.from(xml.getElementsByTagName("*")).filter((el) =>
      ["sp", "pic", "graphicFrame"].includes(el.localName),
    );
    let fallback = 0;
    const parts = shapes.map((el) => {
      const xfrm = child(el, "xfrm"),
        off = xfrm && child(xfrm, "off"),
        ext = xfrm && child(xfrm, "ext");
      const image = doc.picture(links.get(attr(child(el, "blip"), "r:embed"))?.path);
      const tbl = child(el, "tbl");
      const text = nodes(el, "p").map(content).join("\n");
      const isTitle = /title/i.test(attr(child(el, "ph"), "type"));
      const pt =
        Number(attr(child(el, "rPr"), "sz") || attr(child(el, "defRPr"), "sz")) / 100 ||
        (isTitle ? 32 : 18);
      if (!off) fallback += 8;
      const top = off ? (Number(attr(off, "y")) * 100) / height : fallback;
      return {
        text,
        image,
        rows: tbl ? table(tbl) : null,
        style: {
          left: off ? (Number(attr(off, "x")) * 100) / width + "%" : "6%",
          top: top + "%",
          width: ext ? (Number(attr(ext, "cx")) * 100) / width + "%" : "88%",
          height: ext ? (Number(attr(ext, "cy")) * 100) / height + "%" : "84%",
          fontSize: Math.min(10, Math.max(1, (pt * 12700 * 100) / width)) + "cqw",
          fontWeight: isTitle ? 700 : 400,
        },
      };
    });
    return { note, parts };
  });
}
type Slide = ReturnType<typeof slides>[number];
function Canvas({ slide }: { slide: Slide }) {
  return (
    <div
      className="relative aspect-video w-full overflow-hidden bg-white text-left text-black shadow-sm"
      style={{ containerType: "inline-size" }}
    >
      {slide.parts.map((part, i) => (
        <div
          key={i}
          style={part.style}
          className="absolute leading-tight whitespace-pre-wrap wrap-anywhere"
        >
          {part.image ? (
            <img className="size-full object-contain" src={part.image} alt="幻灯片插图" />
          ) : part.rows ? (
            <table className="w-full">
              <tbody>
                {part.rows.map((row, k) => (
                  <tr key={k}>
                    {row.map((v, j) => (
                      <td key={j} className="border p-1">
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            part.text
          )}
        </div>
      ))}
    </div>
  );
}
export function PptxPreviewPane({
  slides,
  go,
  page,
  zoom,
}: {
  slides: Slide[];
  go: (n: number) => void;
  page: number;
  zoom: number;
}) {
  const slide = slides[page - 1]!;
  return (
    <div className="flex h-full">
      <nav
        aria-label="幻灯片导航"
        className="w-1/5 shrink-0 space-y-3 overflow-y-auto border-r bg-dialog p-3"
      >
        {slides.map((item, i) => (
          <button
            type="button"
            key={i}
            aria-label={"第 " + (i + 1) + " 页"}
            aria-current={i + 1 === page ? "page" : undefined}
            className={
              "block w-full rounded-lg border-2 p-1 text-label " +
              (i + 1 === page
                ? "border-primary bg-secondary"
                : "border-transparent hover:bg-accent")
            }
            onClick={() => go(i + 1)}
          >
            <Canvas slide={item} />
            {i + 1}
          </button>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-1 overflow-auto p-5">
          <div style={{ width: zoom * 100 + "%" }} className="m-auto shrink-0">
            <Canvas slide={slide} />
          </div>
        </div>
        {slide.note && (
          <div className="max-h-32 overflow-auto border-t bg-dialog p-4 text-body-sm">
            <strong className="mr-4">演讲者备注</strong>
            {slide.note}
          </div>
        )}
      </div>
    </div>
  );
}
