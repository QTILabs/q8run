// @vitest-environment happy-dom
import { Field, Form, createForm, getInput } from "@formisch/solid/v2";
import { render } from "@solidjs/web";
import userEvent from "@testing-library/user-event";
import { createSignal, flush } from "solid-js";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vitest";
import { formInput } from "~/lib/formisch";
import { Input } from "./input";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

function mount(ui: () => unknown) {
  const container = document.createElement("div");
  document.body.append(container);
  disposers.push(render(() => ui() as never, container));
  flush();
  return container;
}

/**
 * Browsers run microtasks between an element's own listeners and Solid's
 * document-level delegated ones, and SolidUI re-applies a controlled `value`
 * in a microtask. Dispatching from a script can't replay that gap, so these
 * tests probe it: a listener attached to the input itself (it runs right after
 * SolidUI's, before any delegated handler) must already see the new value in
 * state. If it doesn't, the microtask re-applies the stale value in a browser
 * and typed text disappears.
 */
function probeAfterInput(el: HTMLInputElement, read: () => unknown) {
  const seen: unknown[] = [];
  el.addEventListener("input", () => seen.push(read()));
  return seen;
}

describe("controlled inputs keep typed text", () => {
  it("updates a signal before SolidUI's re-apply microtask", async () => {
    const [text, setText] = createSignal("");
    const page = mount(() => (
      <Input value={text()} onValueChange={setText} aria-label="Name" />
    ));
    const el = page.querySelector("input") as HTMLInputElement;
    const seen = probeAfterInput(el, text);

    await userEvent.setup().type(el, "abc");

    expect(seen).toEqual(["a", "ab", "abc"]);
    expect(el.value).toBe("abc");
  });

  it("updates a Formisch field before SolidUI's re-apply microtask", async () => {
    const schema = v.object({ name: v.string(), hours: v.optional(v.number()) });
    const form = createForm({ schema });
    const page = mount(() => (
      <Form of={form} onSubmit={() => {}}>
        <Field of={form} path={["name"]}>
          {(field) => (
            <Input
              {...formInput(field)}
              aria-label="Name"
              value={field.input ?? ""}
            />
          )}
        </Field>
        <Field of={form} path={["hours"]}>
          {(field) => (
            <Input
              {...formInput(field, { number: true })}
              aria-label="Hours"
              type="number"
              value={field.input === undefined ? "" : String(field.input)}
            />
          )}
        </Field>
      </Form>
    ));
    const name = page.querySelector('[aria-label="Name"]') as HTMLInputElement;
    const hours = page.querySelector('[aria-label="Hours"]') as HTMLInputElement;
    const seenName = probeAfterInput(name, () =>
      getInput(form, { path: ["name"] }),
    );
    const seenHours = probeAfterInput(hours, () =>
      getInput(form, { path: ["hours"] }),
    );
    const user = userEvent.setup();

    await user.type(name, "ada");
    await user.type(hours, "24");

    expect(seenName).toEqual(["a", "ad", "ada"]);
    expect(name.value).toBe("ada");
    expect(seenHours).toEqual([2, 24]);
    expect(hours.value).toBe("24");
    expect(getInput(form, { path: ["hours"] })).toBe(24);
  });
});
