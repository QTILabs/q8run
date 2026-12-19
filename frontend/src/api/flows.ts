import { HTTPError } from "ky";
import {
  assertCreatedFlow,
  assertExecutionList,
  assertFlowDetail,
  assertFlowList,
  assertStartResponse,
} from "~/lib/validation";
import type { CreateFlowRequest } from "~/types/flow";
import { api, inWorkspace, workspacePath } from "./client";

export interface SaveFlowRequest {
  expected_version: number;
  name?: string;
  description?: string;
  canvas_nodes: unknown[];
  canvas_edges: unknown[];
  viewport: { x: number; y: number; zoom: number };
}

export const flowsApi = {
  list: () =>
    api.get(inWorkspace("flows")).json<unknown>().then(assertFlowList),

  // Validate at the boundary: the editor casts canvas_nodes/canvas_edges to
  // arrays and maps over them, so a malformed shape must fail fast here.
  get: (id: string) =>
    api
      .get(inWorkspace(`flows/${id}`))
      .json<unknown>()
      .then(assertFlowDetail),

  create: (data: CreateFlowRequest) =>
    api
      .post(inWorkspace("flows"), { json: data })
      .json<unknown>()
      .then(assertCreatedFlow),

  update: (id: string, data: SaveFlowRequest) =>
    api.put(inWorkspace(`flows/${id}`), { json: data }).json<{
      id: string;
      name: string;
      status: string;
      updated_at: string;
      revision: number;
    }>(),

  delete: (id: string) =>
    api.delete(inWorkspace(`flows/${id}`)).json<{ deleted: string }>(),

  start: (id: string) =>
    api
      .post(inWorkspace(`flows/${id}/start`))
      .json<unknown>()
      .then(assertStartResponse),

  stop: (id: string) =>
    api
      .post(inWorkspace(`flows/${id}/stop`))
      .json<{ flow_id: string; status: string }>(),

  export: (id: string) =>
    api
      .get(inWorkspace(`flows/${id}/export`))
      .json<{ q8run_version: string; export_format: number; flow: unknown }>(),

  /** True when the flow exists in the named workspace (a 404 means no). */
  existsIn: (slug: string, id: string): Promise<boolean> =>
    api
      .get(workspacePath(slug, `flows/${id}`), { retry: 0 })
      .then(() => true)
      .catch((error: unknown) => {
        if (error instanceof HTTPError && error.response.status === 404) {
          return false;
        }
        throw error;
      }),

  /** Persisted run history (newest first) for the flow. */
  executions: (id: string) =>
    api
      .get(inWorkspace(`flows/${id}/executions`))
      .json<unknown>()
      .then(assertExecutionList),

  import: (data: unknown) =>
    api
      .post(inWorkspace("flows/import"), { json: data })
      .json<unknown>()
      .then(assertCreatedFlow),
};
