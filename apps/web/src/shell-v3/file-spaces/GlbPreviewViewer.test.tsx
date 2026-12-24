// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Space } from "./client";
import GlbPreviewViewer from "./GlbPreviewViewer";

const { host } = vi.hoisted(() => ({ host: vi.fn(() => null) }));
vi.mock("../../components/doc-host/DocumentReferencesDrawer", () => ({ DocumentHostModal: host }));

it("routes legacy IDs through the document host without reading or saving the original", () => {
  const download = vi.fn(),
    close = vi.fn();
  const space = { id: "sample", native: "project_disk" } as Space;
  renderToStaticMarkup(
    <GlbPreviewViewer
      id="asset&other"
      name="part.glb"
      size={100}
      space={space}
      close={close}
      download={download}
    />,
  );
  expect(host.mock.calls[0]).toContainEqual({
    file: {
      name: "part.glb",
      size: 100,
      space: "project_disk",
      url: "/api/v1/torchling/file-spaces/read?space=sample&id=asset%26other",
    },
    close,
  });
  expect(download).not.toHaveBeenCalled();
});
