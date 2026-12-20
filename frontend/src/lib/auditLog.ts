import type { AuditEvent } from "~/lib/schemas";

/** Filter choices for the activity list: an action prefix per area. */
export const AUDIT_AREAS = [
  { value: "", label: "Everything" },
  { value: "flow.", label: "Flows" },
  { value: "vault.", label: "Vault" },
  { value: "member.", label: "Members" },
  { value: "invite.", label: "Invites" },
  { value: "group_mapping.", label: "SSO group mappings" },
] as const;

const VERBS: Record<string, string> = {
  "flow.create": "Created flow",
  "flow.delete": "Deleted flow",
  "flow.deploy": "Deployed flow",
  "flow.run": "Started a run of",
  "flow.stop": "Stopped flow",
  "vault.store": "Stored credential",
  "vault.delete": "Deleted credential",
  "member.add": "Added member",
  "member.remove": "Removed member",
  "invite.create": "Created an invite",
  "invite.revoke": "Revoked an invite",
  "invite.accept": "Joined through an invite",
  "group_mapping.create": "Mapped SSO group",
  "group_mapping.delete": "Removed an SSO group mapping",
};

/** A readable sentence for an event, e.g. `Deployed flow "Orders"`. */
export function describeAuditEvent(event: AuditEvent): string {
  const verb = VERBS[event.action] ?? event.action;
  const target = event.target_name ?? event.target_id;
  const role =
    typeof event.metadata.role === "string" ? ` as ${event.metadata.role}` : "";
  const subject =
    target && event.target_type !== "invite" ? ` "${target}"` : "";
  return `${verb}${subject}${role}`;
}
