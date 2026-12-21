import { describe, expect, it } from "vitest";
import { lookupField } from "./fieldRegistry";
import { NODE_DEFINITIONS } from "./nodeDefinitions";

describe("webhook node in the editor", () => {
  const def = NODE_DEFINITIONS.find((n) => n.type === "webhook");
  if (!def) throw new Error("webhook node definition is missing");

  it("offers every port the server emits", () => {
    expect(def.outputs.map((o) => o.id)).toEqual([
      "payload",
      "filtered",
      "rejected",
    ]);
  });

  it("lets the user configure what the server reads", () => {
    for (const key of ["secret", "signatureHeader", "eventHeader", "events"]) {
      expect(def.defaultConfig).toHaveProperty(key);
      expect(lookupField("webhook", key), key).toBeDefined();
    }
  });
});
