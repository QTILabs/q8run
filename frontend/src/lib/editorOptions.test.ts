import { describe, expect, it } from "vitest";
import { EMBEDDING_PROVIDERS } from "../features/editor/panels/smartData";
import { lookupField } from "./fieldRegistry";
import { NODE_DEFINITIONS } from "./nodeDefinitions";

describe("editor options match what the server runs", () => {
  it("offers every filter condition the server evaluates", () => {
    const field = lookupField("filter", "condition");
    const values =
      field?.type === "select" ? (field.options ?? []).map((o) => o.value) : [];
    for (const c of ["gte", "lte", "true", "false"]) {
      expect(values).toContain(c);
    }
  });

  it("does not offer Anthropic for embeddings", () => {
    expect(EMBEDDING_PROVIDERS.map((p) => p.value)).toEqual([
      "openai",
      "ollama",
    ]);
  });

  it("json extract has a path field to fill in", () => {
    const def = NODE_DEFINITIONS.find((n) => n.type === "json");
    expect(def?.defaultConfig).toHaveProperty("path");
    expect(lookupField("json", "path")).toBeDefined();
  });

  it("offers no database type the server cannot run", () => {
    const field = lookupField("database", "dbType");
    const values =
      field?.type === "select" ? (field.options ?? []).map((o) => o.value) : [];
    expect(values).toEqual(["postgres", "mysql", "sqlite"]);
  });

  it("TTS has the language field Google reads and image-gen offers DALL-E 2 sizes", () => {
    const tts = NODE_DEFINITIONS.find((n) => n.type === "tts");
    expect(tts?.defaultConfig).toHaveProperty("language");
    expect(lookupField("tts", "language")).toBeDefined();
    const size = lookupField("image-gen", "size");
    const sizes = (size?.options ?? []).map((o) => o.value);
    expect(sizes).toContain("512x512");
  });
});
