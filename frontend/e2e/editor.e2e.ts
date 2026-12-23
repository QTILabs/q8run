import { type Page, type WebSocketRoute, expect, test } from "@playwright/test";
import { uuidV5 } from "../src/lib/uuidV5";
import { FLOW_ID, mockApi } from "./mockApi";

const legacyFlow = {
  id: FLOW_ID,
  name: "Legacy connection graph",
  description: "",
  version: "0.1.0",
  status: "idle",
  revision: 1,
  deployed: false,
  nodes: [],
  edges: [],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
  updated_by: null,
  viewport: { x: 40, y: 40, zoom: 0.8 },
  config: {},
  canvas_nodes: [
    {
      id: "legacy-webhook",
      type: "q8node",
      position: { x: 80, y: 120 },
      data: {
        label: "Webhook",
        type: "webhook",
        category: "input",
        config: { path: "/legacy" },
        status: "idle",
        inputs: [],
        outputs: [{ id: "payload", name: "Payload", type: "object" }],
      },
    },
    {
      id: "legacy-database",
      type: "q8node",
      position: { x: 360, y: 160 },
      data: {
        label: "Database",
        type: "database",
        category: "data",
        config: { dbType: "postgres" },
        status: "idle",
        inputs: [{ id: "query", name: "Query", type: "string" }],
        outputs: [{ id: "results", name: "Results", type: "array" }],
      },
    },
    {
      id: "legacy-http-out",
      type: "q8node",
      position: { x: 640, y: 120 },
      data: {
        label: "HTTP Response",
        type: "http-out",
        category: "output",
        config: { statusCode: 200 },
        status: "idle",
        inputs: [{ id: "input", name: "Input", type: "any" }],
        outputs: [],
      },
    },
  ],
  canvas_edges: [
    {
      id: "edge-1",
      source: "legacy-webhook",
      sourceHandle: "payload",
      target: "legacy-database",
      targetHandle: "query",
    },
    {
      id: "edge-2",
      source: "legacy-database",
      sourceHandle: "results",
      target: "legacy-http-out",
      targetHandle: "input",
    },
  ],
};

const engineId = (canvasId: string) => uuidV5(canvasId, FLOW_ID) as string;

const pastRun = {
  id: "e0000000-0000-4000-8000-000000000001",
  flow_id: FLOW_ID,
  trace_id: "t0000000-0000-4000-8000-000000000001",
  status: "error",
  started_at: "2026-12-19T09:30:00Z",
  completed_at: "2026-12-19T09:30:01Z",
  duration_ms: 1200,
  error: "Notify failed",
  node_logs: {
    version: 1,
    partial: false,
    outputs_dropped: false,
    nodes: {
      [engineId("n1")]: {
        status: "completed",
        duration_us: 800,
        output: { path: "/orders" },
      },
      [engineId("n2")]: {
        status: "completed",
        duration_us: 2400,
        output: { valid: true },
      },
      [engineId("n3")]: { status: "error", error: "connection refused" },
    },
    edges: {
      [`${engineId("n1")}>${engineId("n2")}`]: 1,
      [`${engineId("n2")}>${engineId("n3")}`]: 3,
    },
  },
};

const olderRun = {
  ...pastRun,
  id: "e0000000-0000-4000-8000-000000000002",
  status: "completed",
  error: null,
  node_logs: {},
};

test.describe("editor", () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, { executions: [pastRun, olderRun] });
    await page.goto(`/flow/${FLOW_ID}`);
    await expect(page.locator(".solid-flow__node")).toHaveCount(3);
  });

  test("the desktop palette opens by default and stays toggleable", async ({
    page,
  }, info) => {
    const rail = page.getByRole("navigation", { name: "Node tools" });
    await expect(rail).toBeVisible();
    const palette = page.getByRole("complementary", { name: "Node palette" });
    await expect(palette).toBeVisible();
    const control = page.locator(".solid-flow__controls-button").first();
    await expect(control).toHaveCSS("width", "32px");
    await expect(control).toHaveCSS("height", "32px");

    await rail.getByRole("button", { name: "Hide node list" }).click();
    await expect(palette).toHaveCount(0);
    await expect(rail).toBeVisible();

    await rail.getByRole("button", { name: "Show node list" }).click();
    await expect(palette).toBeVisible();
    await expect(rail).toBeVisible();
    await page.screenshot({
      path: `/tmp/q8run-shots/${info.project.name}-editor-palette-open.png`,
    });

    await rail.getByRole("button", { name: "Add node" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
  test("a fresh narrow editor starts with the palette collapsed", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 640, height: 800 });
    await page.reload();
    await expect(
      page.getByRole("complementary", { name: "Node palette" }),
    ).toHaveCount(0);
  });

  test("legacy graph connections render from the canonicalized flow", async ({
    page,
  }) => {
    await mockApi(page, { flow: legacyFlow });
    await page.goto(`/flow/${FLOW_ID}`);
    await expect(page.getByTestId("node-legacy-webhook")).toBeVisible();
    await expect(page.getByTestId("node-legacy-database")).toBeVisible();
    await expect(page.getByTestId("node-legacy-http-out")).toBeVisible();
    const edges = page.locator(".solid-flow__edge .q8-edge-path");
    await expect(edges).toHaveCount(2);
    await expect(edges.nth(0)).toBeVisible();
    await expect(edges.nth(1)).toBeVisible();
  });

  test("a node can be deactivated from its toolbar and from the keyboard", async ({
    page,
  }) => {
    const node = page.getByTestId("node-n2");
    await node.click();
    await page.getByRole("button", { name: /^Deactivate/ }).click();
    await expect(node).toHaveAttribute("data-disabled", "true");
    await expect(node).toContainText("Off");

    await page.keyboard.press("d");
    await expect(node).not.toHaveAttribute("data-disabled", "true");
    await page.keyboard.press("d");
    await expect(node).toHaveAttribute("data-disabled", "true");
  });

  test("a sticky note is added, written, recoloured and resized", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Add sticky note" }).click();
    const note = page.locator("[data-testid^=note-]");
    await expect(note).toHaveCount(1);

    await note.dblclick();
    await page.getByRole("textbox", { name: "Note text" }).fill("Retry twice");
    await page.getByRole("textbox", { name: "Note text" }).blur();
    await expect(note).toContainText("Retry twice");

    await page.getByRole("button", { name: "Note colour: warning" }).click();
    await expect(
      page.getByRole("button", { name: "Note colour: warning" }),
    ).toHaveAttribute("aria-pressed", "true");

    const before = await note.boundingBox();
    const handle = page
      .locator(
        ".solid-flow__resize-control.handle.bottom.right, .react-flow__resize-control.handle.bottom.right, [class*=resize-control][class*=bottom][class*=right]",
      )
      .first();
    const box = await handle.boundingBox();
    if (!before || !box) throw new Error("note or handle not measurable");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 80, { steps: 6 });
    await page.mouse.up();
    const after = await note.boundingBox();
    expect(after?.width).toBeGreaterThan(before.width + 80);

    // Notes are not flow nodes: no Run-output row, no config dialog.
    await note.dblclick();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a past run is put on the canvas and read in two columns", async ({
    page,
  }, info) => {
    await page.getByRole("tab", { name: "Past runs" }).click();
    // The older run has no node log to show.
    const buttons = page.getByRole("button", { name: /Show on canvas/ });
    await expect(buttons).toHaveCount(2);
    await expect(buttons.nth(1)).toBeDisabled();
    await buttons.first().click();

    await expect(page.getByTestId("node-n1")).toHaveAttribute(
      "data-status",
      "success",
    );
    await expect(page.getByTestId("node-n3")).toHaveAttribute(
      "data-status",
      "error",
    );
    await expect(page.locator(".q8-edge-count")).toContainText([
      "1 item",
      "3 items",
    ]);

    const banner = page.getByTestId("replay-banner");
    await expect(banner).toContainText("Past run");
    // Opens on the failed node.
    await expect(page.getByTestId("node-run-detail")).toContainText(
      "connection refused",
    );
    await page
      .getByRole("button", { name: /Validate/ })
      .last()
      .click();
    await expect(page.getByTestId("node-run-detail")).toContainText(
      '"valid": true',
    );
    await page.screenshot({
      path: `/tmp/q8run-shots/${info.project.name}-editor-replay.png`,
    });

    await banner.getByRole("button", { name: "Back to live" }).click();
    await expect(page.getByTestId("node-n3")).toHaveAttribute(
      "data-status",
      "idle",
    );
    await expect(banner).toHaveCount(0);
  });
});

test.describe("realtime run panels", () => {
  const LIVE = "a0000000-0000-4000-8000-0000000000aa";
  const OLD = "a0000000-0000-4000-8000-0000000000bb";
  const OTHER_FLOW = "f2222222-2222-4222-8222-222222222222";

  /** Opens the editor with a socket the test controls; nothing reaches a server. */
  async function openEditor(page: Page, executions: unknown[]) {
    await mockApi(page, { executions });
    const sockets: WebSocketRoute[] = [];
    await page.routeWebSocket("**/ws/engine?*", (ws) => {
      sockets.push(ws);
    });
    await page.goto(`/flow/${FLOW_ID}`);
    await expect(page.locator(".solid-flow__node")).toHaveCount(3);
    await expect.poll(() => sockets.length).toBe(1);
    const emit = (frame: Record<string, unknown>, index = sockets.length - 1) =>
      sockets[index].send(JSON.stringify(frame));
    return { sockets, emit };
  }

  test("past runs follow storage, not the terminal frame, and refresh after a reconnect", async ({
    page,
  }) => {
    const executions: unknown[] = [
      {
        ...pastRun,
        id: "e0000000-0000-4000-8000-0000000000a1",
        trace_id: LIVE,
        status: "running",
        error: null,
        completed_at: null,
        duration_ms: null,
      },
    ];
    const { sockets, emit } = await openEditor(page, executions);
    await page.getByRole("tab", { name: "Past runs" }).click();
    const row = page.getByRole("listitem").filter({ hasText: LIVE });
    await expect(row).toContainText("running");

    emit({ type: "flow_started", flow_id: FLOW_ID, trace_id: LIVE });
    // The terminal frame beats the storage write: history still says running.
    emit({ type: "flow_completed", flow_id: FLOW_ID, trace_id: LIVE });
    await expect(row).toContainText("running");

    executions[0] = {
      ...(executions[0] as object),
      status: "completed",
      completed_at: "2026-12-19T09:30:01Z",
      duration_ms: 900,
    };
    emit({ type: "execution_changed", flow_id: FLOW_ID, trace_id: LIVE });
    await expect(row).toContainText("completed");
    await expect(
      row.getByRole("button", { name: "Show on canvas" }),
    ).toBeEnabled();

    // A run finishes while the socket is down and nothing is broadcast.
    sockets[0].close();
    executions.unshift({
      ...pastRun,
      id: "e0000000-0000-4000-8000-0000000000a2",
      trace_id: OLD,
      status: "completed",
      error: null,
    });
    await expect(
      page.getByRole("listitem").filter({ hasText: OLD }),
    ).toContainText("completed", { timeout: 15_000 });
    expect(sockets.length).toBe(2);
  });

  test("a run's node preview shows live and is not overwritten by another trace or flow", async ({
    page,
  }) => {
    const { emit } = await openEditor(page, []);
    emit({ type: "flow_started", flow_id: FLOW_ID, trace_id: LIVE });
    emit({
      type: "node_completed",
      trace_id: LIVE,
      node_id: engineId("n2"),
      duration_us: 1200,
      output: { preview: "fresh" },
    });
    await page.getByRole("button", { name: "Expand output" }).click();
    const nodes = page.getByRole("list", { name: "Nodes in this run" });
    await nodes.getByRole("button", { name: /Validate/ }).click();
    const detail = page.getByTestId("node-run-detail");
    await expect(detail).toContainText('"preview": "fresh"');

    emit({
      type: "node_completed",
      trace_id: OLD,
      node_id: engineId("n2"),
      output: { preview: "stale" },
    });
    emit({ type: "flow_started", flow_id: OTHER_FLOW, trace_id: OLD });
    emit({ type: "flow_error", flow_id: FLOW_ID, trace_id: OLD });
    // Frames are handled in order: a later marker proves the stale ones landed.
    emit({
      type: "node_completed",
      trace_id: LIVE,
      node_id: engineId("n3"),
      output: { preview: "marker" },
    });
    await expect(nodes.getByRole("button", { name: /Notify/ })).toBeVisible();
    await expect(detail).toContainText('"preview": "fresh"');
    await expect(detail).not.toContainText("stale");
  });
});
