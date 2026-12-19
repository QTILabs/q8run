import { useQuery } from "@tanstack/solid-query";
import { type Accessor, createMemo } from "solid-js";
import { authService } from "~/api/auth";
import { flowsApi } from "~/api/flows";
import { openApiApi } from "~/api/openapi";
import { pluginsApi } from "~/api/plugins";
import { vaultApi } from "~/api/vault";
import { workspacesApi } from "~/api/workspaces";
import { NODE_DEFINITIONS } from "~/lib/nodeDefinitions";
import { useAuth } from "~/state/auth";
import { qk } from "./keys";

/** Waits before each automatic retry of a failed plugin list request. */
export const PLUGIN_RETRY_DELAYS_MS = [500, 2000];

/** Plugins are optional: the built-in palette works without them. */
export function pluginsQueryOptions(slug: string) {
  return {
    queryKey: qk.plugins(slug),
    queryFn: () => pluginsApi.list(),
    retry: PLUGIN_RETRY_DELAYS_MS.length,
    retryDelay: (attempt: number) =>
      PLUGIN_RETRY_DELAYS_MS[attempt] ??
      PLUGIN_RETRY_DELAYS_MS[PLUGIN_RETRY_DELAYS_MS.length - 1] ??
      0,
    staleTime: 60_000,
  };
}

/** The active workspace slug. Pages render only when a workspace exists. */
function useSlug(): Accessor<string> {
  const auth = useAuth();
  return () => auth.activeSlug() ?? "";
}

export function useAuthConfig() {
  return useQuery(() => ({
    queryKey: qk.authConfig(),
    queryFn: () => authService.config(),
    staleTime: 60_000,
  }));
}

/** The signed-in user as GET /auth/me reports it, with live workspace roles. */
export function useProfile() {
  return useQuery(() => ({
    queryKey: qk.profile(),
    queryFn: () => authService.me(),
  }));
}

export function useFlows() {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.flows(slug()),
    queryFn: () => flowsApi.list(),
    enabled: slug() !== "",
  }));
}

export function useFlow(id: Accessor<string>) {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.flow(slug(), id()),
    queryFn: () => flowsApi.get(id()),
    enabled: slug() !== "" && id() !== "",
    // The editor owns the working copy; refetch only on demand.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  }));
}

export function useExecutions(flowId: Accessor<string>) {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.executions(slug(), flowId()),
    queryFn: () => flowsApi.executions(flowId()),
    enabled: slug() !== "" && flowId() !== "",
  }));
}

export function useVault() {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.vault(slug()),
    queryFn: async () => (await vaultApi.list()).keys ?? [],
    enabled: slug() !== "",
  }));
}

export function usePlugins() {
  const slug = useSlug();
  return useQuery(() => ({
    ...pluginsQueryOptions(slug()),
    enabled: slug() !== "",
  }));
}

export function useOpenApiSpecs() {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.openApiSpecs(slug()),
    queryFn: () => openApiApi.list(),
    enabled: slug() !== "",
  }));
}

export function useMembers(enabled: Accessor<boolean> = () => true) {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.members(slug()),
    queryFn: () => workspacesApi.listMembers(slug()),
    enabled: slug() !== "" && enabled(),
  }));
}

export function useInvites(enabled: Accessor<boolean> = () => true) {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.invites(slug()),
    queryFn: () => workspacesApi.listInvites(slug()),
    enabled: slug() !== "" && enabled(),
  }));
}

export function useGroupMappings(enabled: Accessor<boolean> = () => true) {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.groupMappings(slug()),
    queryFn: () => workspacesApi.listGroupMappings(slug()),
    enabled: slug() !== "" && enabled(),
  }));
}

export function useInvitePreview(token: Accessor<string>) {
  return useQuery(() => ({
    queryKey: qk.invitePreview(token()),
    queryFn: () => workspacesApi.previewInvite(token()),
    staleTime: Number.POSITIVE_INFINITY,
  }));
}

/** Built-in node definitions plus the workspace's plugin nodes (when loaded). */
export function useNodeDefinitions() {
  const plugins = usePlugins();
  // Memoized: many components read this, and the list only changes with plugins.
  const definitions = createMemo(() => [
    ...NODE_DEFINITIONS,
    ...(plugins.status === "success" ? plugins.data : []),
  ]);
  return {
    definitions,
    pluginStatus: () => plugins.status,
    retryPlugins: () => void plugins.refetch(),
  };
}

/** Operations of one stored OpenAPI spec; idle until a spec is chosen. */
export function useOpenApiOperations(specId: Accessor<string>) {
  const slug = useSlug();
  return useQuery(() => ({
    queryKey: qk.openApiOperations(slug(), specId()),
    queryFn: () => openApiApi.operations(specId()),
    enabled: slug() !== "" && specId() !== "",
  }));
}
