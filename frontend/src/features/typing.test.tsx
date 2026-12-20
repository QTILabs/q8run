// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NODE_DEFINITIONS, createNodeData } from "~/lib/nodeDefinitions";
import { qk } from "~/queries/keys";
import { LoginPage } from "./auth/LoginPage";
import { RegisterPage } from "./auth/RegisterPage";
import { NodeConfigForm } from "./editor/panels/ConfigPanel";
import { nodeDataStore } from "./typing.helpers";

// Keyboard typing must keep every character: these tests type through real
// key events (not programmatic `value =` writes), one character at a time.

vi.mock("@solidjs/router", () => ({
  useNavigate: () => () => {},
  useSearchParams: () => [{}, () => {}],
  useParams: () => ({}),
}));

vi.mock("~/state/auth", () => {
  const idle = { mutate: () => {}, isPending: false, error: null };
  return {
    useAuth: () => ({
      activeSlug: () => "test-workspace",
      activeRole: () => "owner",
      user: () => null,
      login: idle,
      register: idle,
    }),
  };
});

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function mount(ui: () => unknown) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Number.POSITIVE_INFINITY, retry: false },
    },
  });
  queryClient.setQueryData(qk.authConfig(), {
    oidcEnabled: false,
    localEnabled: true,
    oidcOnly: false,
    oidcButtonLabel: null,
  });
  queryClient.setQueryData(qk.vault("test-workspace"), []);
  queryClient.setQueryData(qk.plugins("test-workspace"), []);
  const container = document.createElement("div");
  document.body.append(container);
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={queryClient}>
          {ui() as never}
        </QueryClientProvider>
      ),
      container,
    ),
  );
  flush();
  return container;
}

const input = (container: HTMLElement, selector: string) =>
  container.querySelector<HTMLInputElement>(selector) as HTMLInputElement;

describe("typing into form inputs", () => {
  it("keeps typed text on the login form", async () => {
    const user = userEvent.setup();
    const page = mount(() => <LoginPage />);
    const fields = page.querySelectorAll("input");
    expect(fields.length).toBeGreaterThanOrEqual(2);

    await user.type(fields[0] as HTMLInputElement, "alice@example.com");
    await user.type(fields[1] as HTMLInputElement, "s3cret-pass");

    expect((fields[0] as HTMLInputElement).value).toBe("alice@example.com");
    expect((fields[1] as HTMLInputElement).value).toBe("s3cret-pass");
  });

  it("keeps typed text on the register form", async () => {
    const user = userEvent.setup();
    const page = mount(() => <RegisterPage />);

    await user.type(input(page, "#register-email"), "bob@example.com");
    await user.type(input(page, "#register-username"), "bobby");
    await user.type(input(page, "#register-password"), "hunter2hunter2");

    expect(input(page, "#register-email").value).toBe("bob@example.com");
    expect(input(page, "#register-username").value).toBe("bobby");
    expect(input(page, "#register-password").value).toBe("hunter2hunter2");
  });

  it("keeps typed text in node config inputs", async () => {
    const user = userEvent.setup();
    const definition = NODE_DEFINITIONS.find((n) => n.type === "http-request");
    if (!definition) throw new Error("missing http-request definition");
    const data = createNodeData(definition);
    const node = nodeDataStore(data);
    const page = mount(() => (
      <NodeConfigForm
        nodeId="n1"
        data={node.data}
        status="idle"
        onClose={() => {}}
        onUpdate={node.onUpdate}
      />
    ));

    const name = input(page, "#config-node-name");
    await user.clear(name);
    await user.type(name, "Fetch orders");
    expect(name.value).toBe("Fetch orders");
  });
});
