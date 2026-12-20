import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { flowsApi } from "~/api/flows";
import { notifyError } from "~/components/common/notify";
import type { EngineEvent } from "~/lib/schemas";
import { qk } from "~/queries/keys";
import { useAuth } from "./auth";
import { useEditor } from "./editor";
import { hasPendingFlowJob, useEngine } from "./engine";

/** Public base URL the registered hook routes are reachable at. */
function routeBase(): string {
  const port = window.location.port === "5173" ? "7700" : window.location.port;
  return `${window.location.protocol}//${window.location.hostname}${port ? `:${port}` : ""}`;
}

/**
 * Start/stop for a flow, shared by the editor toolbar and the flow list.
 * Starting maps the engine's node ids onto the canvas so run status can be
 * shown; both calls refresh the cached flow list afterwards.
 */
export function useRunControls() {
  const queryClient = useQueryClient();
  const auth = useAuth();
  const { engine } = useEngine();
  const editor = useEditor();

  const refreshFlows = () => {
    const slug = auth.activeSlug();
    if (slug) void queryClient.invalidateQueries({ queryKey: qk.flows(slug) });
  };

  const start = useMutation(() => ({
    mutationFn: (id: string) => flowsApi.start(id),
    onMutate: () => {
      // Old mapping out: new events queue until the fresh map arrives.
      engine.setNodeMap({});
    },
    onSuccess: (res, id) => {
      // Hook flows stay live after deploy; run-once flows don't.
      if (editor.meta.flowId === id) {
        editor.setDeployed(
          res.status === "deployed" || res.status === "scheduled",
        );
      }
      if (res.status === "queued" && res.trace_id) {
        engine.addLog({
          type: "flow_queued",
          flow_id: id,
          trace_id: res.trace_id,
        });
      }
      if (editor.meta.flowId === id) engine.setNodeMap(res.node_map);
      if (res.routes && res.routes.length > 0) {
        const base = routeBase();
        const routes = res.routes
          .map((r) => `  ${r.method} ${base}${r.path}`)
          .join("\n");
        engine.addLog({
          type: "routes_registered",
          flow_id: id,
          routes,
        } as EngineEvent);
      }
      refreshFlows();
    },
    onError: (err) => notifyError(err, "Could not start the flow"),
  }));

  const stop = useMutation(() => ({
    mutationFn: async (id: string) => {
      const wasQueued = hasPendingFlowJob(engine.state.logs, id);
      await flowsApi.stop(id);
      return wasQueued;
    },
    onSuccess: (wasQueued, id) => {
      if (wasQueued) engine.addLog({ type: "flow_queue_stopped", flow_id: id });
      if (editor.meta.flowId === id) editor.setDeployed(false);
      refreshFlows();
    },
    onError: (err) => notifyError(err, "Could not stop the flow"),
  }));

  return { start, stop };
}
