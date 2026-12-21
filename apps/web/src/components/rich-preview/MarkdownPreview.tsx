import { SectionHeading } from "@rakazo/ui-web";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

// No fetchable links. Only raster data with a matching signature can become an image.
function imageSource(url: string, key: string) {
  if (key !== "src") return undefined;
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([a-z0-9+/]+={0,2})$/i.exec(url);
  if (!match) return undefined;
  const encoded = match[2]!;
  try {
    const head = atob(encoded.slice(0, 24));
    switch (match[1]?.toLowerCase()) {
      case "png":
        return head.startsWith("\x89PNG\r\n\x1a\n") ? url : undefined;
      case "jpeg":
        return head.startsWith("\xff\xd8\xff") ? url : undefined;
      case "gif":
        return /^GIF8[79]a/.test(head) ? url : undefined;
      case "webp":
        return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP" ? url : undefined;
    }
  } catch {
    return undefined;
  }
}

export function MarkdownPreview({ text }: { text: string }) {
  return (
    <div className="whitespace-normal">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        urlTransform={imageSource}
        components={{
          h1: ({ children }) => (
            <SectionHeading as="h2" variant="heading" className="mb-5 text-heading1 font-bold">
              {children}
            </SectionHeading>
          ),
          h2: ({ children }) => (
            <SectionHeading
              as="h2"
              variant="heading"
              className="mt-6 mb-2 text-heading2 font-semibold"
            >
              {children}
            </SectionHeading>
          ),
          a: ({ children }) => <span>{children}</span>,
          p: ({ children }) => <p className="my-3">{children}</p>,
          img: ({ src, alt }) =>
            typeof src === "string" && src ? (
              <img className="my-3 inline-block max-w-full rounded-lg" src={src} alt={alt ?? ""} />
            ) : (
              <span className="text-muted-foreground">{alt || "图片"}（已阻止）</span>
            ),
          table: ({ children }) => (
            <div className="my-5 overflow-auto">
              <table className="w-full border-collapse text-body-sm">{children}</table>
            </div>
          ),
          th: ({ children, style }) => (
            <th style={style} className="border bg-secondary px-3 py-2 text-left">
              {children}
            </th>
          ),
          td: ({ children, style }) => (
            <td style={style} className="border px-3 py-2">
              {children}
            </td>
          ),
          ul: ({ children }) => <ul className="my-2 list-disc pl-6">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal pl-6">{children}</ol>,
          pre: ({ children }) => (
            <pre className="my-3 overflow-x-auto rounded-lg bg-muted p-4 whitespace-pre">
              {children}
            </pre>
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
