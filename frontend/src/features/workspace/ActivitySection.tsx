import { useQuery } from "@tanstack/solid-query";
import { Errored, For, Loading, Show, createSignal } from "solid-js";
import { workspacesApi } from "~/api/workspaces";
import { OptionSelect } from "~/components/common/OptionSelect";
import { PageLoading } from "~/components/common/Spinner";
import { notifyError } from "~/components/common/notify";
import { Button } from "~/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { AUDIT_AREAS, describeAuditEvent } from "~/lib/auditLog";
import type { AuditEvent } from "~/lib/schemas";
import { qk } from "~/queries/keys";

const WHEN = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Who did what in this workspace, newest first (admins and owners; ADR 0027). */
export function ActivitySection(props: { slug: string }) {
  const [area, setArea] = createSignal("");
  // Older pages fetched with "Load more"; reset when the filter changes.
  const [older, setOlder] = createSignal<AuditEvent[]>([]);
  const [cursor, setCursor] = createSignal<string | null | undefined>(
    undefined,
  );
  const [loadingMore, setLoadingMore] = createSignal(false);

  const first = useQuery(() => ({
    queryKey: qk.audit(props.slug, area()),
    queryFn: () =>
      workspacesApi.listAuditEvents(props.slug, {
        action: area() || undefined,
      }),
    staleTime: 0,
  }));

  const events = () => [...(first.data?.events ?? []), ...older()];
  // Until "Load more" has run, the next page is the one the first reply names.
  const nextCursor = () =>
    cursor() === undefined ? (first.data?.next_cursor ?? null) : cursor();

  const changeArea = (next: string) => {
    setArea(next);
    setOlder([]);
    setCursor(undefined);
  };

  const loadMore = async () => {
    const before = nextCursor();
    if (!before) return;
    setLoadingMore(true);
    try {
      const page = await workspacesApi.listAuditEvents(props.slug, {
        action: area() || undefined,
        before,
      });
      setOlder([...older(), ...page.events]);
      setCursor(page.next_cursor);
    } catch (err) {
      notifyError(err, "Failed to load more activity");
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section>
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 class="text-base font-medium">Activity</h2>
          <p class="mt-1 max-w-prose text-sm text-muted-foreground">
            Changes to flows, credentials, members and invites. Credential
            values and invite links are never recorded.
          </p>
        </div>
        <OptionSelect
          aria-label="Filter activity"
          class="w-48"
          value={area()}
          options={AUDIT_AREAS}
          onChange={changeArea}
        />
      </div>
      <Errored
        fallback={
          <p role="alert" class="mt-4 text-sm text-destructive">
            Could not load the activity log.
          </p>
        }
      >
        <Loading fallback={<PageLoading label="Loading activity…" />}>
          <Show
            when={events().length > 0}
            fallback={
              <p class="mt-6 text-sm text-muted-foreground">
                Nothing recorded yet.
              </p>
            }
          >
            <Table class="mt-4">
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <For each={events()}>
                  {(event) => (
                    <TableRow>
                      <TableCell class="whitespace-nowrap text-muted-foreground">
                        <time datetime={event.created_at}>
                          {WHEN.format(new Date(event.created_at))}
                        </time>
                      </TableCell>
                      <TableCell>{event.actor_name ?? "System"}</TableCell>
                      <TableCell class="break-words">
                        {describeAuditEvent(event)}
                      </TableCell>
                    </TableRow>
                  )}
                </For>
              </TableBody>
            </Table>
            <Show when={nextCursor()}>
              <Button
                class="mt-4"
                variant="outline"
                disabled={loadingMore()}
                onClick={loadMore}
              >
                Load more
              </Button>
            </Show>
          </Show>
        </Loading>
      </Errored>
    </section>
  );
}
