import { safeParse } from "valibot";
import { describe, expect, it } from "vitest";
import { CreateWorkspaceFormSchema } from "./formSchemas";

describe("CreateWorkspaceFormSchema", () => {
  it("limits names to 100 Unicode code points", () => {
    expect(
      safeParse(CreateWorkspaceFormSchema, { name: "😀".repeat(100) }).success,
    ).toBe(true);
    expect(
      safeParse(CreateWorkspaceFormSchema, { name: "😀".repeat(101) }).success,
    ).toBe(false);
  });
});
