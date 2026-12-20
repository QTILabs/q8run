import { parse } from "valibot";
import { api, inWorkspace } from "~/api/client";
import { type McpTool, McpToolsResponseSchema } from "~/lib/schemas";

export type { McpTool } from "~/lib/schemas";

export const mcpApi = {
  listTools: (
    serverUrl: string,
    bearerToken?: string,
    signal?: AbortSignal,
  ): Promise<McpTool[]> => {
    const json: { serverUrl: string; bearerToken?: string } = { serverUrl };
    if (bearerToken) json.bearerToken = bearerToken;
    return api
      .post(inWorkspace("mcp/tools"), {
        json,
        timeout: 20_000,
        retry: 0,
        signal,
      })
      .json<unknown>()
      .then((response) => parse(McpToolsResponseSchema, response).tools);
  },
};
