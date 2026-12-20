import { describe, expect, it } from "vitest";
import { describeAuditEvent } from "./auditLog";
import type { AuditEvent } from "./schemas";

const event = (over: Partial<AuditEvent>): AuditEvent => ({
  id: "e1",
  actor_user_id: "u1",
  actor_name: "alice",
  action: "flow.deploy",
  target_type: "flow",
  target_id: "f1",
  target_name: "Orders",
  metadata: {},
  created_at: "2026-12-20T00:00:00Z",
  ...over,
});

describe("describeAuditEvent", () => {
  it("names the flow it happened to", () => {
    expect(describeAuditEvent(event({}))).toBe('Deployed flow "Orders"');
  });

  it("falls back to the id when the name was not recorded", () => {
    expect(describeAuditEvent(event({ target_name: null }))).toBe(
      'Deployed flow "f1"',
    );
  });

  it("adds the role for member events", () => {
    expect(
      describeAuditEvent(
        event({
          action: "member.add",
          target_type: "member",
          target_name: "bob",
          metadata: { role: "viewer" },
        }),
      ),
    ).toBe('Added member "bob" as viewer');
  });

  it("does not show an invite id and keeps unknown actions readable", () => {
    expect(
      describeAuditEvent(
        event({
          action: "invite.create",
          target_type: "invite",
          target_name: null,
        }),
      ),
    ).toBe("Created an invite");
    expect(describeAuditEvent(event({ action: "thing.happened" }))).toBe(
      'thing.happened "Orders"',
    );
  });
});
