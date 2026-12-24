// @vitest-environment jsdom
import { deflateSync, strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { parseDrawio } from "./drawio";
import { mindMap, openXmind } from "./xmind";
import { xml } from "./xml";
import { openZip } from "./zip-reader";

it.each([
  [
    "content.json",
    JSON.stringify([{ rootTopic: { title: "研发", children: { attached: [{ title: "验收" }] } } }]),
  ],
  [
    "content.xml",
    '<xmap-content xmlns="urn:xmind:xmap:xmlns:content:2.0"><sheet><topic><title>研发</title><children><topics type="attached"><topic><title>验收</title></topic></topics></children></topic></sheet></xmap-content>',
  ],
])("lays out offline XMind %s", async (name, source) => {
  const bytes = zipSync({ [name]: strToU8(source) });
  const zip = openZip(
    { read: async (at, n) => bytes.slice(at, at + n).buffer },
    bytes.length,
    new AbortController().signal,
  );
  const sheets = await openXmind(zip);
  const graph = mindMap(sheets[0]!);
  expect(graph.nodes.map((n) => n.label)).toEqual(["研发", "验收"]);
  expect(graph.edges).toEqual([["0", "1"]]);
});
const model =
  '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" vertex="1" value="&lt;b&gt;标题&lt;/b&gt;" style="image=https://example.invalid;"><mxGeometry x="20" y="10" width="140" height="40"/></mxCell><mxCell id="2" vertex="1" value="结束"><mxGeometry x="230" y="10" width="80" height="40"/></mxCell><mxCell edge="1" source="1" target="2"/></root></mxGraphModel>';
function compressed(value: string) {
  return Buffer.from(deflateSync(strToU8(encodeURIComponent(value)))).toString("base64");
}
it.each([model, compressed(model)])(
  "reads Drawio nodes, literal labels and connections",
  (payload) => {
    const graph = parseDrawio(xml(`<diagram>${payload}</diagram>`));
    expect(graph.edges).toEqual([["1", "2"]]);
    expect(graph.nodes[0]).toMatchObject({ label: "<b>标题</b>", x: 20, w: 140 });
    expect(JSON.stringify(graph)).not.toContain("example.invalid");
  },
);
it("rejects oversized inflation and expanded DTDs", () => {
  for (const text of [" ".repeat(100000), `<!DOCTYPE mxGraphModel>${model}`]) {
    expect(() => parseDrawio(xml(`<diagram>${compressed(text)}</diagram>`))).toThrow();
  }
});
