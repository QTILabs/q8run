import { parse } from "valibot";
import { api, inWorkspace } from "~/api/client";
import {
  type OpenApiOperationsResponse,
  OpenApiOperationsResponseSchema,
  OpenApiSpecListSchema,
  type OpenApiSpecSummary,
  OpenApiSpecSummarySchema,
} from "~/lib/schemas";

export type {
  OpenApiOperation,
  OpenApiOperationsResponse,
  OpenApiSpecSummary,
} from "~/lib/schemas";

export const openApiApi = {
  list: (): Promise<OpenApiSpecSummary[]> =>
    api
      .get(inWorkspace("openapi-specs"))
      .json<unknown>()
      .then((r) => parse(OpenApiSpecListSchema, r).specs),

  operations: (id: string): Promise<OpenApiOperationsResponse> =>
    api
      .get(inWorkspace(`openapi-specs/${encodeURIComponent(id)}/operations`))
      .json<unknown>()
      .then((r) => parse(OpenApiOperationsResponseSchema, r)),

  create: (
    name: string,
    spec: Record<string, unknown>,
  ): Promise<OpenApiSpecSummary> =>
    api
      .post(inWorkspace("openapi-specs"), { json: { name, spec }, retry: 0 })
      .json<unknown>()
      .then((r) => parse(OpenApiSpecSummarySchema, r)),

  remove: (id: string): Promise<void> =>
    api
      .delete(inWorkspace(`openapi-specs/${encodeURIComponent(id)}`), {
        retry: 0,
      })
      .then(() => undefined),
};
