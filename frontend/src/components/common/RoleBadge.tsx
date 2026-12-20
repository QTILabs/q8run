import { Badge } from "~/components/ui/badge";

// Roles read as rank, in neutral tones: colour is kept for status and the brand.
const ROLE_STYLE: Record<string, string> = {
  owner: "border-transparent bg-foreground text-background",
  admin: "border-transparent bg-secondary text-secondary-foreground",
  developer: "bg-muted text-foreground",
  viewer: "text-muted-foreground",
};

/** A workspace role as a colour-coded badge. */
export function RoleBadge(props: { role: string }) {
  return (
    <Badge
      variant="outline"
      class={`capitalize ${ROLE_STYLE[props.role] ?? ""}`}
    >
      {props.role}
    </Badge>
  );
}
