// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuditEvent } from "~/lib/schemas";

const listAuditEvents = vi.fn();
vi.mock("~/api/workspaces", () => ({
  workspacesApi: {
    listAuditEvents: (...args: unknown[]) => listAuditEvents(...args),
  },
}));

import { ActivitySection } from "./ActivitySection";

const event = (n: number, action = "flow.deploy"): AuditEvent => ({
  id: `e${n}`,
  actor_user_id: "u1",
  actor_name: "alice",
  action,
  target_type: "flow",
  target_id: `f${n}`,
  target_name: `Flow ${n}`,
  metadata: {},
  created_at: "2026-12-20T00:00:00Z",
});

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  listAuditEvents.mockReset();
});

const settle = async () => {
  for (let i = 0; i < 3; i++) {
    flush();
    await new Promise((r) => setTimeout(r, 0));
  }
};

async function open() {
  disposers.push(
    render(
      () => (
        <QueryClientProvider client={new QueryClient()}>
          <ActivitySection slug="team" />
        </QueryClientProvider>
      ),
      document.body,
    ),
  );
  await settle();
}

const rows = () =>
  [...document.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");

describe("activity section", () => {
  it("lists events with who and what, and says when there are none", async () => {
    listAuditEvents.mockResolvedValue({
      events: [event(2), event(1, "flow.create")],
      next_cursor: null,
    });
    await open();
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("alice");
    expect(rows()[0]).toContain('Deployed flow "Flow 2"');
    expect(rows()[1]).toContain('Created flow "Flow 1"');
    expect(document.body.textContent).not.toContain("Load more");
  });

  it("loads the next page with the cursor and appends it", async () => {
    listAuditEvents
      .mockResolvedValueOnce({ events: [event(2)], next_cursor: "c1" })
      .mockResolvedValueOnce({ events: [event(1)], next_cursor: null });
    await open();
    expect(rows()).toHaveLength(1);

    const more = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Load more",
    ) as HTMLButtonElement;
    await userEvent.setup().click(more);
    await settle();

    expect(listAuditEvents).toHaveBeenLastCalledWith("team", {
      action: undefined,
      before: "c1",
    });
    expect(rows()).toHaveLength(2);
    expect(document.body.textContent).not.toContain("Load more");
  });

  it("shows an empty message", async () => {
    listAuditEvents.mockResolvedValue({ events: [], next_cursor: null });
    await open();
    expect(document.body.textContent).toContain("Nothing recorded yet");
  });
});
