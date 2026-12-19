import { Badge } from "~/components/ui/badge";

const ROLE_STYLE: Record<string, string> = {
  owner: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  admin: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  developer: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  viewer: "bg-muted text-muted-foreground",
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
