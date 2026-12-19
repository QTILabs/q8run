import ky from "ky";
import { parse } from "valibot";
import { AuthConfigSchema, UserInfoSchema } from "~/lib/schemas";
import {
  assertAuthResponse,
  assertSessionResponse,
  assertWorkspaceList,
} from "~/lib/validation";

const authApi = ky.create({
  prefixUrl: "/api/v1/auth",
  timeout: 10000,
  // Send/receive the HttpOnly session cookie (SEC-009).
  credentials: "include",
});

export type {
  AuthConfig,
  AuthResponse,
  UserInfo,
  Workspace,
  WorkspaceRole,
} from "~/lib/schemas";

export const authService = {
  register: (email: string, username: string, password: string) =>
    authApi
      .post("register", { json: { email, username, password } })
      .json<unknown>()
      .then(assertAuthResponse),

  login: (email: string, password: string) =>
    authApi
      .post("login", { json: { email, password } })
      .json<unknown>()
      .then(assertAuthResponse),

  config: () =>
    authApi
      .get("config")
      .json<unknown>()
      .then((value) => parse(AuthConfigSchema, value)),

  // Auth is carried by the session cookie; no token argument needed.
  me: () =>
    authApi
      .get("me")
      .json<unknown>()
      .then((v) => parse(UserInfoSchema, v)),

  // Session probe used on load: always 200 with { user } (null if not signed
  // in), so the browser console stays clean.
  session: () =>
    authApi.get("session").json<unknown>().then(assertSessionResponse),

  workspaces: () =>
    ky
      .get("/api/v1/workspaces", { credentials: "include", timeout: 10000 })
      .json<unknown>()
      .then(assertWorkspaceList),

  logout: () => authApi.post("logout").json<{ status: string }>(),
};
