import type { ConnectorTool } from "@rakazo/adapter-kit";

export const LOCAL_BROWSER_SNAPSHOT_TOOL = "local_browser_snapshot";
export const LOCAL_BROWSER_ACT_TOOL = "local_browser_act";
export const LOCAL_BROWSER_BLIND_FILL_TOOL = "local_browser_blind_fill";

export const LOCAL_BROWSER_TOOL_NAMES: ReadonlySet<string> = new Set([
  LOCAL_BROWSER_SNAPSHOT_TOOL,
  LOCAL_BROWSER_ACT_TOOL,
  LOCAL_BROWSER_BLIND_FILL_TOOL,
]);

export const localBrowserTools: ConnectorTool[] = [
  {
    name: LOCAL_BROWSER_SNAPSHOT_TOOL,
    description:
      "Read a sanitized accessibility/interactive element snapshot of the user's currently authorized active tab in their local Chrome browser. Password and payment fields are automatically masked as [MASKED]; cookies and storage are never read. Only available in the user's personal zero-peer workspace when their local Chrome extension is paired.",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          maxLength: 200,
          description: "Optional filter query to narrow returned interactive elements.",
        },
        maxElements: {
          type: "integer",
          minimum: 1,
          maximum: 200,
          default: 120,
          description: "Maximum number of interactive elements to include (default 120, max 200).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: LOCAL_BROWSER_ACT_TOOL,
    description:
      "Perform up to 12 controlled actions (click, fill, type, scroll, navigate) on the user's currently authorized active tab in their local Chrome browser. First write to an origin or high-risk actions require user confirmation inside Chrome. Navigation is strictly restricted to session-whitelisted non-denylisted origins.",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        actions: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          items: {
            type: "object",
            properties: {
              kind: {
                type: "string",
                enum: ["click", "fill", "type", "scroll", "navigate"],
              },
              ref: {
                type: "string",
                minLength: 1,
                maxLength: 64,
              },
              text: {
                type: "string",
                maxLength: 4000,
              },
              url: {
                type: "string",
                maxLength: 2048,
              },
              direction: {
                type: "string",
                enum: ["up", "down"],
              },
              amount: {
                type: "number",
                minimum: 1,
                maximum: 10000,
              },
            },
            required: ["kind"],
            additionalProperties: false,
          },
        },
      },
      required: ["actions"],
      additionalProperties: false,
    },
  },
  {
    name: LOCAL_BROWSER_BLIND_FILL_TOOL,
    description:
      "Blind-fill a saved Vault website login field (username or password) into a ref in the user's local Chrome browser. Pass only the Vault credential name and field label; the secret is end-to-end encrypted with the extension session key and never returned to model context.",
    readOnly: false,
    inputSchema: {
      type: "object",
      properties: {
        ref: {
          type: "string",
          minLength: 1,
          maxLength: 64,
          description: "Target input element ref from local_browser_snapshot (e.g. e12).",
        },
        secret: {
          type: "string",
          minLength: 1,
          maxLength: 120,
          description: "Vault login credential name from list_secrets.",
        },
        field: {
          type: "string",
          minLength: 1,
          maxLength: 120,
          description: "Field label in the saved login (e.g. username or password).",
        },
      },
      required: ["ref", "secret", "field"],
      additionalProperties: false,
    },
  },
];
