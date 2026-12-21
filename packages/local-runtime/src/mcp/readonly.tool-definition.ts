const path = { type: "string", maxLength: 4096, description: "Relative path in the snapshot." };
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const tools = [
  {
    name: "list_files",
    description:
      "List up to 500 files and directories recursively. Omit path for the whole snapshot.",
    inputSchema: { type: "object", properties: { path }, additionalProperties: false },
    annotations,
  },
  {
    name: "read_file",
    description: "Read up to 256 KiB of UTF-8 text from a snapshot file.",
    inputSchema: {
      type: "object",
      properties: { path },
      required: ["path"],
      additionalProperties: false,
    },
    annotations,
  },
  {
    name: "search_text",
    description:
      "Find a case-insensitive literal substring in a directory or the whole snapshot. Searches the first 256 KiB of up to 200 files and returns up to 100 matching lines.",
    inputSchema: {
      type: "object",
      properties: { path, query: { type: "string", minLength: 1, maxLength: 256 } },
      required: ["query"],
      additionalProperties: false,
    },
    annotations,
  },
];
