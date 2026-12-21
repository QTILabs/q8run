import * as v from "valibot";
import { GrantableRoleSchema } from "./schemas";

/** Form schemas (formisch + valibot). Server response schemas live in `schemas.ts`. */

export const LoginFormSchema = v.object({
  email: v.pipe(
    v.string(),
    v.nonEmpty("Enter your email"),
    v.email("Enter a valid email address"),
  ),
  password: v.pipe(v.string(), v.nonEmpty("Enter your password")),
});

export const RegisterFormSchema = v.object({
  email: v.pipe(
    v.string(),
    v.nonEmpty("Enter your email"),
    v.email("Enter a valid email address"),
  ),
  username: v.pipe(v.string(), v.trim(), v.nonEmpty("Choose a username")),
  password: v.pipe(v.string(), v.nonEmpty("Choose a password")),
});

export const CreateFlowFormSchema = v.object({
  name: v.pipe(v.string(), v.trim(), v.nonEmpty("Give the flow a name")),
});
export const CreateWorkspaceFormSchema = v.object({
  name: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("Enter a workspace name"),
    v.check((name) => [...name].length <= 100, "Use at most 100 characters"),
  ),
});

export const VaultFormSchema = v.object({
  key: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("Enter a key"),
    v.regex(/^[A-Za-z0-9_.:/-]+$/, "Use letters, numbers and _ . : / - only"),
  ),
  value: v.pipe(v.string(), v.nonEmpty("Enter a value")),
});

export const AddMemberFormSchema = v.object({
  email: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty("Enter the member's email"),
    v.email("Enter a valid email address"),
  ),
  role: GrantableRoleSchema,
});

export const GroupMappingFormSchema = v.object({
  group: v.pipe(v.string(), v.trim(), v.nonEmpty("Enter the group name")),
  role: GrantableRoleSchema,
});

export const InviteFormSchema = v.object({
  role: GrantableRoleSchema,
  email: v.pipe(
    v.string(),
    v.trim(),
    v.check(
      (value) => value === "" || v.is(v.pipe(v.string(), v.email()), value),
      "Enter a valid email address",
    ),
  ),
  expiresInHours: v.pipe(
    v.number("Enter a number of hours"),
    v.integer("Use whole hours"),
    v.minValue(1, "At least 1 hour"),
    v.maxValue(24 * 90, "At most 90 days"),
  ),
  maxUses: v.pipe(
    v.string(),
    v.trim(),
    v.check(
      (value) => value === "" || /^[1-9][0-9]*$/.test(value),
      "Enter a whole number, or leave empty for unlimited",
    ),
  ),
});

export const OpenApiUploadFormSchema = v.object({
  name: v.pipe(v.string(), v.trim(), v.nonEmpty("Name the spec")),
});
