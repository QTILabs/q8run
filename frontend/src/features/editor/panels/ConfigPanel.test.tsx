import { render } from "@solidjs/web";
// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NODE_DEFINITIONS, createNodeData } from "~/lib/nodeDefinitions";
import { qk } from "~/queries/keys";
import type { NodeStatus } from "~/types/flow";
import { NodeConfigForm } from "./ConfigPanel";

// The panel reads the active workspace for its vault and plugin queries.
vi.mock("~/state/auth", () => ({
  useAuth: () => ({
    activeSlug: () => "test-workspace",
    activeRole: () => "owner",
  }),
}));

const disposers: Array<() => void> = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function renderConfigPanel(
  nodeType: string,
  configOverrides: Record<string, unknown> = {},
  status: NodeStatus = "idle",
) {
  const definition = NODE_DEFINITIONS.find((node) => node.type === nodeType);
  if (!definition) throw new Error(`Missing node definition: ${nodeType}`);
  const data = createNodeData(definition);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Number.POSITIVE_INFINITY, retry: false },
    },
  });
  // An empty vault and no plugins, so nothing reaches the network.
  queryClient.setQueryData(qk.vault("test-workspace"), []);
  queryClient.setQueryData(qk.plugins("test-workspace"), []);

  const container = document.createElement("div");
  document.body.append(container);
  const dispose = render(
    () => (
      <QueryClientProvider client={queryClient}>
        <NodeConfigForm
          nodeId="config-test-node"
          data={{ ...data, config: { ...data.config, ...configOverrides } }}
          status={status}
          onClose={() => {}}
          onUpdate={() => {}}
        />
      </QueryClientProvider>
    ),
    container,
  );
  disposers.push(dispose);
  flush();
  return container.innerHTML;
}

describe("Resonate config form", () => {
  it("shows invoke fields and requires its bearer token to come from the workspace vault", () => {
    const markup = renderConfigPanel("resonate");

    expect(markup).toContain("Invoke");
    expect(markup).toContain("Server Url");
    expect(markup).toContain("Function");
    expect(markup).toContain("Group");
    expect(markup).toContain("Args");
    expect(markup).toContain("Mode");
    expect(markup).toContain(
      'aria-label="Resonate bearer token: select from vault"',
    );
    expect(markup).toContain("Select credential");
    expect(markup).not.toContain("Manual");
    expect(markup).not.toContain("Promise Id");
    expect(markup).not.toContain("Resolution");
  });

  it("shows resolve fields instead of invoke-only configuration", () => {
    const markup = renderConfigPanel("resonate", { action: "resolve" });

    expect(markup).toContain("Promise Id");
    expect(markup).toContain("Value");
    expect(markup).toContain("Resolution");
    expect(markup).toContain("Resolved");
    expect(markup).not.toContain("Function");
    expect(markup).not.toContain("Group");
    expect(markup).not.toContain("Args");
    expect(markup).not.toContain("Mode");
  });

  it("shows the rejected resolution when it is chosen", () => {
    const markup = renderConfigPanel("resonate", {
      action: "resolve",
      resolution: "rejected",
    });

    expect(markup).toContain("Rejected");
  });
});

describe("ZEN decision config form", () => {
  it("uses JSON editors for JDM and context with save validation guidance", () => {
    const markup = renderConfigPanel("zen_decision");

    expect(markup).toContain("Decision");
    expect(markup).toContain("Context");
    expect(markup).toContain("Validated with ZEN on save and execution");
    expect(markup).toContain('aria-label="ZEN decision decision"');
    expect(markup).toContain('aria-label="ZEN decision context"');
  });
});

describe("Duckle config form", () => {
  it("uses a vault-only bearer field and an object-valued JSON params editor", () => {
    const markup = renderConfigPanel("duckle");

    expect(markup).toContain("Server Url");
    expect(markup).toContain("Bearer Token");
    expect(markup).toContain("pipelines/orders_etl.json");
    expect(markup).toContain("Params");
    expect(markup).toContain("Values support {payload.path} templates.");
    expect(markup).toContain(
      'aria-label="Duckle bearer token: select from vault"',
    );
    expect(markup).toContain('aria-label="Duckle params JSON"');
    expect(markup).not.toContain("Manual");
  });
});

describe("Flyte 2 config form", () => {
  it("shows pinned-task fields and requires a workspace-vault bearer token", () => {
    const markup = renderConfigPanel("flyte2");

    expect(markup).toContain("Server Url");
    expect(markup).toContain("Task Name");
    expect(markup).toContain("Task Version");
    expect(markup).toContain("Inputs");
    expect(markup).toContain(
      "Wait for the Flyte run and resume downstream nodes",
    );
    expect(markup).toContain(
      'aria-label="Flyte 2 bearer token: select from vault"',
    );
    expect(markup).not.toContain("Manual");
  });
});

describe("replay-protected webhook auth form", () => {
  it("offers HMAC-SHA256 replay protection and explains its signed headers", () => {
    const markup = renderConfigPanel("webhook-trigger", {
      authType: "hmac-sha256-replay",
    });

    expect(markup).toContain("HMAC-SHA256 with replay protection");
    expect(markup).toContain("X-Q8-Timestamp");
    expect(markup).toContain("X-Q8-Nonce");
    expect(markup).toContain("X-Q8-Signature");
    expect(markup).toContain(
      "timestamp + newline + nonce + newline + raw body",
    );
    expect(markup).toContain("HMAC-SHA256 secret key");
    expect(markup).toContain('aria-label="Webhook auth token"');
  });

  it("labels the legacy HMAC mode as body-only so it is not mistaken for replay protection", () => {
    const markup = renderConfigPanel("webhook-trigger", { authType: "hmac" });

    expect(markup).toContain("HMAC-SHA256 (body only, no replay protection)");
    expect(markup).toContain("HMAC-SHA256 secret key");
    expect(markup).not.toContain("X-Q8-Nonce");
  });
});

describe("node header", () => {
  it("shows the node's run status", () => {
    expect(renderConfigPanel("debug", {}, "waiting_external")).toContain(
      "Waiting for external task",
    );
  });
});
