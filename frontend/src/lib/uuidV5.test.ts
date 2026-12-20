import { describe, expect, it } from "vitest";
import { uuidV5 } from "./uuidV5";

const DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

describe("uuidV5", () => {
  it("matches the RFC 4122 reference values", () => {
    expect(uuidV5("python.org", DNS)).toBe(
      "886313e1-3b8a-5372-9b90-0c9aee199e5d",
    );
    // Same flow id + canvas id always give the id the server assigns the node.
    expect(uuidV5("node_123", "c0471bc2-1111-4222-8333-444455556666")).toBe(
      "c25f6bce-0b84-54c3-af2a-6cd78a2c6b1f",
    );
  });

  it("handles names longer than one SHA-1 block", () => {
    expect(uuidV5("x".repeat(200), DNS)).toBe(
      "ddcc691a-b8e2-53e5-b059-6a232874b2eb",
    );
  });

  it("rejects a namespace that is not a UUID", () => {
    expect(uuidV5("a", "flow-1")).toBeNull();
  });
});
