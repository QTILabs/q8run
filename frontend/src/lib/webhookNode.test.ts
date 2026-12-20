import { describe, expect, it } from "vitest";
import { NODE_DEFINITIONS } from "./nodeDefinitions";
import { lookupField } from "./fieldRegistry";

describe("webhook node in the editor", () => {
  const def = NODE_DEFINITIONS.find((n) => n.type === "webhook")!;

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
