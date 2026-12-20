import {
  ArrowLeft,
  CircleAlert,
  Play,
  Plus,
  Redo2,
  Save,
  Square,
  Undo2,
} from "@lucide/solid";
import { useParams } from "@solidjs/router";
import { useQueryClient } from "@tanstack/solid-query";
import { HTTPError } from "ky";
import { For, Show, createEffect, createSignal, onSettled } from "solid-js";
import { flowsApi } from "~/api/flows";
import { ConfirmDialog } from "~/components/common/ConfirmDialog";
import { PageLoading } from "~/components/common/Spinner";
import { notifyError } from "~/components/common/notify";
import { Logo } from "~/components/layout/Logo";
import { ThemeToggle } from "~/components/layout/ThemeToggle";
import { Avatar, AvatarFallback } from "~/components/ui/avatar";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  type NodeDefinition,
  findNodeDefinitionIn,
} from "~/lib/nodeDefinitions";
import { canEdit } from "~/lib/returnTo";
import { STICKY_DEFAULT } from "~/lib/stickyNote";
import { useFlow, useNodeDefinitions, usePlugins } from "~/queries/hooks";
import { qk } from "~/queries/keys";
import { useAuth } from "~/state/auth";
import { useEditor } from "~/state/editor";
import { hasPendingFlowJob, useEngine } from "~/state/engine";
import { logPanel } from "~/state/logPanel";
import { useRunControls } from "~/state/runControls";
import { type CanvasApi, FlowCanvas } from "./canvas/FlowCanvas";
import { deleteSelection } from "./canvas/deleteActions";
import { markOpenNodeHintShown, shouldShowOpenNodeHint } from "./nodeHint";
import { ConfigPanel } from "./panels/ConfigPanel";
import { ExecutionLog } from "./panels/ExecutionLog";
import { NodePalette } from "./toolbar/NodePalette";
import { NodePicker } from "./toolbar/NodePicker";
import { NodeRail } from "./toolbar/NodeRail";

const MAX_AVATARS = 5;

/** True when a key event targets something the user is typing into. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, .cm-editor") !== null
  );
}

function initials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || "?";
}

export function EditorPage() {
  const params = useParams();
  const id = () => params.id ?? "";
  const auth = useAuth();
  const editor = useEditor();
  const { engine, sendPresence } = useEngine();
  const queryClient = useQueryClient();
  const { start, stop } = useRunControls();
  const { definitions } = useNodeDefinitions();
  const plugins = usePlugins();
  const flow = useFlow(id);

  const editable = () => canEdit(auth.activeRole());
  const [canvas, setCanvas] = createSignal<CanvasApi | null>(null);
  // Canvas first: the left palette is opt-in; the node creator panel is the main way to add.
  const [paletteOpen, setPaletteOpen] = createSignal(false);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const [renaming, setRenaming] = createSignal(false);
  // One-time hint that nodes open with a double-click; gone after 8 s or on first open.
  const [hintOpen, setHintOpen] = createSignal(false);
  createEffect(
    () => editable() && editor.nodes.length > 0 && !editor.meta.configOpen,
    (ready) => {
      if (!ready || hintOpen() || !shouldShowOpenNodeHint()) return;
      markOpenNodeHintShown();
      setHintOpen(true);
      const timer = setTimeout(() => setHintOpen(false), 8000);
      return () => clearTimeout(timer);
    },
  );
  createEffect(
    () => editor.meta.configOpen,
    (open) => {
      if (open) setHintOpen(false);
    },
  );
  let canvasArea: HTMLDivElement | undefined;

  // A past run is shown with the log panel open, which shrinks the canvas;
  // fit the nodes into what is left once the layout has settled.
  createEffect(
    () => engine.state.replay?.executionId,
    (executionId) => {
      if (!executionId) return;
      const timer = setTimeout(() => canvas()?.fitView(), 120);
      return () => clearTimeout(timer);
    },
  );

  // ── Loading ────────────────────────────────────────────
  // Plugin nodes load first so saved plugin nodes get enriched like built-ins.
  // A deep link may open under the wrong workspace: switch to the member
  // workspace that holds the flow, unless the user just changed workspace.
  let previousSlug = auth.activeSlug();
  let allowDeepLinkSwitch = true;
  let loadedKey = "";
  let resetKey = "";
  createEffect(
    () => {
      const slug = auth.activeSlug();
      return {
        slug,
        flowId: id(),
        key: `${slug}/${id()}`,
        loadedFlowId: editor.meta.flowId,
        pluginsReady: plugins.status !== "pending",
        detail: flow.status === "success" ? flow.data : null,
        error: flow.status === "error" ? flow.error : null,
      };
    },
    ({ slug, flowId, key, loadedFlowId, pluginsReady, detail, error }) => {
      if (!flowId) return;
      if (resetKey !== key) {
        resetKey = key;
        allowDeepLinkSwitch = previousSlug === slug;
        previousSlug = slug;
        if (loadedFlowId !== flowId) editor.clear();
      }
      if (!pluginsReady) return;
      if (detail) {
        if (loadedKey === key) return;
        loadedKey = key;
        editor.loadFlow(detail);
        return;
      }
      if (!error) return;
      void (async () => {
        if (
          allowDeepLinkSwitch &&
          error instanceof HTTPError &&
          error.response.status === 404
        ) {
          allowDeepLinkSwitch = false;
          try {
            // The switch changes the active workspace and re-runs this effect.
            if (await auth.switchForFlow(flowId)) return;
          } catch {
            // Not a member anywhere else: keep the original 404.
          }
        }
        console.error("Failed to load flow:", error);
        editor.setLoadError(
          error instanceof Error ? error.message : "Failed to load flow",
        );
      })();
    },
  );

  // Advisory presence: tell the server which flow this tab has open.
  createEffect(
    () => ({ flowId: id(), connected: engine.state.connected }),
    ({ flowId, connected }) => {
      if (!flowId || !connected) return;
      sendPresence("join", flowId);
      return () => sendPresence("leave", flowId);
    },
  );

  // Surface save failures (a conflict has its own dialog).
  createEffect(
    () => editor.meta.saveError,
    (message) => {
      if (message && !editor.meta.saveConflict)
        void notifyError(message, message);
    },
  );

  // ── Actions ────────────────────────────────────────────

  const viewport = () => canvas()?.getViewport() ?? { x: 0, y: 0, zoom: 1 };
  const flowId = () => editor.meta.flowId;

  const save = () => {
    if (!editable() || !editor.meta.dirty) return Promise.resolve();
    return editor.save(viewport());
  };

  const run = async () => {
    const target = flowId();
    if (!target) return;
    if (editor.meta.dirty) {
      await editor.save(viewport());
      // A failed or conflicted save must not deploy stale graph.
      if (editor.meta.dirty || editor.meta.saveConflict) return;
    }
    start.mutate(target);
  };

  const running = () =>
    engine.state.running ||
    editor.meta.deployed ||
    hasPendingFlowJob(engine.state.logs, flowId());

  /** Adds a sticky note at the middle of the visible canvas. */
  const addNoteAtCenter = () => {
    const api = canvas();
    const rect = canvasArea?.getBoundingClientRect();
    const position =
      api && rect
        ? api.screenToFlowPosition({
            x: rect.left + rect.width / 2 - STICKY_DEFAULT.width / 2,
            y: rect.top + rect.height / 2 - STICKY_DEFAULT.height / 2,
          })
        : { x: 120, y: 120 };
    editor.addNote(position);
  };

  /** Adds a node at the middle of the visible canvas (palette click, Ctrl+K). */
  const addAtCenter = (def: NodeDefinition) => {
    // With a node selected, the new one goes to its right and is wired in.
    const selected = editor.meta.selectedNodeId;
    if (selected) {
      const free = editor.firstFreeOutput(selected);
      if (free && editor.addNodeAfter(selected, free, def)) return;
    }
    const api = canvas();
    const rect = canvasArea?.getBoundingClientRect();
    const origin =
      api && rect
        ? api.screenToFlowPosition({
            x: rect.left + rect.width / 2 - 90,
            y: rect.top + rect.height / 2 - 40,
          })
        : { x: 120, y: 120 };
    // Slide down-right until the spot is free, so nodes never stack exactly.
    const position = { ...origin };
    const taken = () =>
      editor.nodes.some(
        (n) =>
          Math.abs(n.position.x - position.x) < 170 &&
          Math.abs(n.position.y - position.y) < 90,
      );
    for (let i = 0; i < 20 && taken(); i++) {
      position.x += 30;
      position.y += 30;
    }
    const nodeId = editor.addNode(def, position);
    editor.selectNode(nodeId);
    editor.openConfig(nodeId);
  };

  const dropNode = (type: string, screen: { x: number; y: number }) => {
    const def = findNodeDefinitionIn(type, definitions());
    const api = canvas();
    if (!def || !api) return;
    const nodeId = editor.addNode(def, api.screenToFlowPosition(screen));
    editor.selectNode(nodeId);
    editor.openConfig(nodeId);
  };

  const reload = async () => {
    const target = flowId();
    if (!target) return;
    try {
      const detail = await queryClient.fetchQuery({
        queryKey: qk.flow(auth.activeSlug() ?? "", target),
        queryFn: () => flowsApi.get(target),
        staleTime: 0,
      });
      editor.loadFlow(detail);
    } catch (err) {
      void notifyError(err, "Could not reload the flow");
    }
  };

  const commitRename = (name: string) => {
    setRenaming(false);
    const next = name.trim();
    if (next && next !== editor.meta.flowName) editor.setFlowName(next);
  };

  // ── Keyboard ───────────────────────────────────────────

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "s") {
        e.preventDefault();
        void save();
        return;
      }
      if (e.key === "Escape" && editor.meta.configOpen) {
        // Dialogs, menus and pickers consume Escape themselves; this is the bare canvas case.
        const overlay = document.querySelector(
          '[role="dialog"],[role="menu"],[role="listbox"],[data-open]',
        );
        if (!e.defaultPrevented && !overlay) {
          editor.closeConfig();
          return;
        }
      }
      if (!editable()) return;
      if (mod && key === "k") {
        e.preventDefault();
        setPickerOpen(true);
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) editor.redo();
        else editor.undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        editor.redo();
      } else if (
        e.key === "Enter" &&
        !mod &&
        editor.meta.selectedNodeId &&
        !editor.meta.configOpen &&
        // Enter on a focused button or link means "press it", not "open the node".
        !(e.target as HTMLElement | null)?.closest?.("button,a,[role=button]")
      ) {
        e.preventDefault();
        editor.openConfig(editor.meta.selectedNodeId);
      } else if (mod && key === "d") {
        e.preventDefault();
        editor.duplicateNodes(
          editor.nodes.filter((n) => n.selected).map((n) => n.id),
        );
      } else if (!mod && !e.altKey && e.shiftKey && key === "s") {
        e.preventDefault();
        addNoteAtCenter();
      } else if (!mod && !e.altKey && !e.shiftKey && key === "d") {
        e.preventDefault();
        const picked = editor.nodes.filter((n) => n.selected).map((n) => n.id);
        const single = editor.meta.selectedNodeId;
        editor.toggleDisabled(picked.length > 0 || !single ? picked : [single]);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelection(editor);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const presenceUsers = () => {
    const target = flowId();
    return target ? (engine.state.presence[target] ?? []) : [];
  };

  return (
    <div class="flex h-screen flex-col bg-background">
      <header class="relative flex h-12 shrink-0 items-center gap-2 border-b bg-card px-3">
        <a
          href="/"
          class="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted"
          aria-label="Back to flows"
          title="Back to flows"
        >
          <ArrowLeft class="size-4" />
        </a>
        <Logo class="h-8" />
        <div class="flex min-w-0 items-center gap-2">
          <Show
            when={renaming()}
            fallback={
              <button
                type="button"
                class="max-w-72 truncate text-sm font-semibold"
                title={editable() ? "Double-click to rename" : undefined}
                onDblClick={() => editable() && setRenaming(true)}
              >
                {editor.meta.flowName}
              </button>
            }
          >
            <Input
              aria-label="Flow name"
              class="w-60"
              value={editor.meta.flowName}
              ref={(el: HTMLInputElement) => queueMicrotask(() => el.select())}
              onBlur={(e) => commitRename(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitRename(e.currentTarget.value);
                if (e.key === "Escape") setRenaming(false);
              }}
            />
          </Show>
          <Show when={editable()}>
            <span class="text-xs text-muted-foreground" aria-live="polite">
              {editor.meta.saving
                ? "Saving…"
                : editor.meta.dirty
                  ? "Unsaved"
                  : "Saved"}
            </span>
          </Show>
          <Show when={!editable()}>
            <Badge variant="outline">View only</Badge>
          </Show>
        </div>

        <ToggleGroup
          aria-label="Editor view"
          variant="outline"
          size="sm"
          class="absolute left-1/2 -translate-x-1/2"
          value={[
            logPanel.expanded() && logPanel.tab() === "history"
              ? "executions"
              : "editor",
          ]}
          deselectable={false}
          onValueChange={(v: string[]) => {
            if (v[0] === "executions") {
              logPanel.setTab("history");
              logPanel.setExpanded(true);
            } else {
              logPanel.setTab("live");
              logPanel.setExpanded(false);
            }
          }}
        >
          <ToggleGroupItem value="editor">Editor</ToggleGroupItem>
          <ToggleGroupItem value="executions">Executions</ToggleGroupItem>
        </ToggleGroup>

        <div class="flex-1" />

        <Show when={presenceUsers().length > 0}>
          <ul
            class="flex items-center -space-x-1.5"
            aria-label="People editing this flow"
          >
            <For each={presenceUsers().slice(0, MAX_AVATARS)}>
              {(user) => (
                <li title={user.username}>
                  <Avatar size="sm">
                    <AvatarFallback>{initials(user.username)}</AvatarFallback>
                  </Avatar>
                </li>
              )}
            </For>
            <Show when={presenceUsers().length > MAX_AVATARS}>
              <li class="pl-2 text-xs text-muted-foreground">
                +{presenceUsers().length - MAX_AVATARS}
              </li>
            </Show>
          </ul>
        </Show>

        <span
          class={[
            "size-2 rounded-full",
            engine.state.connected ? "bg-success" : "bg-muted-foreground/40",
          ]}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a status dot, not an image; the label names the state
          role="img"
          aria-label={
            engine.state.connected
              ? "Live updates connected"
              : "Live updates offline"
          }
          title={
            engine.state.connected
              ? "Live updates connected"
              : "Live updates offline"
          }
        />
        <Show when={editable()}>
          <div class="flex items-center gap-2 text-sm">
            <span class="text-muted-foreground" aria-hidden="true">
              Active
            </span>
            <Switch
              aria-label="Active"
              checked={editor.meta.deployed}
              disabled={!flowId() || start.isPending || stop.isPending}
              onCheckedChange={(on: boolean) => {
                if (on) void run();
                else if (flowId()) stop.mutate(flowId() as string);
              }}
            />
          </div>
        </Show>

        <Show when={editable()}>
          <div class="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Undo"
              title="Undo (Ctrl/⌘ Z)"
              disabled={!editor.meta.canUndo}
              onClick={() => editor.undo()}
            >
              <Undo2 />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Redo"
              title="Redo (Ctrl/⌘ Shift Z)"
              disabled={!editor.meta.canRedo}
              onClick={() => editor.redo()}
            >
              <Redo2 />
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPickerOpen(true)}
              title="Add node (Ctrl/⌘ K)"
            >
              <Plus /> Add node
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={
                !editor.meta.dirty ||
                editor.meta.saving ||
                editor.meta.revision === null
              }
              onClick={() => void save()}
              title="Save (Ctrl/⌘ S)"
            >
              <Save /> {editor.meta.saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </Show>
        <ThemeToggle />
      </header>

      <div class="flex min-h-0 flex-1">
        <Show when={editable()}>
          <NodeRail
            open={paletteOpen()}
            onToggle={() => setPaletteOpen(!paletteOpen())}
            onAddNode={() => setPickerOpen(true)}
            onAddNote={addNoteAtCenter}
          />
        </Show>
        <Show when={editable() && paletteOpen()}>
          <NodePalette onAdd={addAtCenter} />
        </Show>
        <div class="flex min-w-0 flex-1 flex-col">
          <div
            class="relative min-h-0 flex-1"
            ref={(el) => {
              canvasArea = el;
            }}
          >
            <Show
              when={editor.meta.loadError === null}
              fallback={
                <div class="flex h-full items-center justify-center p-6">
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <CircleAlert />
                      </EmptyMedia>
                      <EmptyTitle>Could not open this flow</EmptyTitle>
                      <EmptyDescription>
                        {editor.meta.loadError}
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <a href="/" class="text-xs underline">
                        Back to flows
                      </a>
                    </EmptyContent>
                  </Empty>
                </div>
              }
            >
              <Show
                when={flowId() === id()}
                fallback={<PageLoading label="Loading flow…" />}
              >
                <Show when={hintOpen()}>
                  <output class="q8-hint pointer-events-none absolute bottom-20 left-1/2 z-10 -translate-x-1/2 rounded-full border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md">
                    Double-click a node to configure it
                  </output>
                </Show>
                <FlowCanvas
                  onApi={setCanvas}
                  onAddNode={() => setPickerOpen(true)}
                  onAddNote={addNoteAtCenter}
                  onTidied={() => canvas()?.fitView()}
                  onDropNode={dropNode}
                />
                <Show when={editable() && editor.nodes.length > 0}>
                  <div class="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
                    <Show
                      when={running()}
                      fallback={
                        <Button
                          type="button"
                          size="lg"
                          class="pointer-events-auto shadow-md"
                          onClick={() => void run()}
                          disabled={
                            !flowId() || start.isPending || editor.meta.saving
                          }
                          title="Save, deploy and start this flow"
                        >
                          <Play /> Test workflow
                        </Button>
                      }
                    >
                      <Button
                        type="button"
                        size="lg"
                        variant="destructive"
                        class="pointer-events-auto shadow-md"
                        onClick={() =>
                          flowId() && stop.mutate(flowId() as string)
                        }
                        disabled={stop.isPending}
                      >
                        <Square /> Stop
                      </Button>
                    </Show>
                  </div>
                </Show>
                <Show when={editor.nodes.length === 0}>
                  <div class="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                    <Show
                      when={editable()}
                      fallback={
                        <p class="text-sm text-muted-foreground">
                          This flow is empty.
                        </p>
                      }
                    >
                      <button
                        type="button"
                        class="pointer-events-auto flex h-32 w-52 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-card/60 text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        onClick={() => setPickerOpen(true)}
                      >
                        <Plus class="size-6" />
                        <span class="text-sm font-medium">Add first step</span>
                        <span class="text-xs">or press Ctrl/⌘ K</span>
                      </button>
                    </Show>
                  </div>
                </Show>
              </Show>
            </Show>
          </div>
          <ExecutionLog />
        </div>
        <Show when={editable()}>
          <ConfigPanel />
        </Show>
      </div>

      <NodePicker
        open={pickerOpen()}
        onOpenChange={setPickerOpen}
        title="Add a node"
        onPick={(def) => {
          setPickerOpen(false);
          addAtCenter(def);
        }}
      />
      <NodePicker
        open={editor.meta.addAfter !== null}
        onOpenChange={(open) => {
          if (!open) editor.cancelAddAfter();
        }}
        title="Add the next node"
        onPick={(def) => {
          const target = editor.meta.addAfter;
          if (target) editor.addNodeAfter(target.nodeId, target.handle, def);
        }}
      />

      <NodePicker
        open={editor.meta.insertOn !== null}
        onOpenChange={(open) => {
          if (!open) editor.cancelInsertOn();
        }}
        title="Insert a node on the connection"
        onPick={(def) => {
          const edgeId = editor.meta.insertOn;
          if (edgeId) editor.insertNodeOnEdge(edgeId, def);
        }}
      />

      <ConfirmDialog
        open={editor.meta.saveConflict !== null}
        title="This flow was changed by someone else"
        subtitle="Overwrite their version with yours, or reload to discard your edits and pick up theirs."
        confirmLabel="Overwrite"
        cancelLabel="Reload"
        onConfirm={() => void editor.overwrite(viewport())}
        onCancel={() => {
          void reload();
        }}
      >
        <button
          type="button"
          class="text-xs underline"
          onClick={() => editor.dismissConflict()}
        >
          Keep editing without saving
        </button>
      </ConfirmDialog>
    </div>
  );
}
