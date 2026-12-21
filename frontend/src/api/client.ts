import ky from "ky";
import { loginUrl } from "~/lib/returnTo";

// Auth is carried by the HttpOnly session cookie (SEC-009): `credentials:
// "include"` sends it with every request, so no Authorization header or
// localStorage token is needed. /api is same-origin (the dev
// server proxies them), so the SameSite=Lax cookie is sent.

let activeWorkspaceSlug: string | null = null;

/** The workspace workspace-scoped requests are sent to (client-side state). */
export function setActiveWorkspaceSlug(slug: string | null) {
  activeWorkspaceSlug = slug;
}

export function getActiveWorkspaceSlug(): string | null {
  return activeWorkspaceSlug;
}

/** `w/{slug}/{path}` for an explicit workspace. The slug is only a label: the
 *  server still checks the caller's live membership on every request. */
export function workspacePath(slug: string, path: string): string {
  return `w/${encodeURIComponent(slug)}/${path}`;
}

/** `w/{slug}/{path}` for the active workspace. */
export function inWorkspace(path: string): string {
  if (!activeWorkspaceSlug) throw new Error("No active workspace");
  return workspacePath(activeWorkspaceSlug, path);
}

export const api = ky.create({
  prefixUrl: "/api/v1",
  timeout: 10000,
  retry: 2,
  credentials: "include",
  hooks: {
    afterResponse: [
      (_request, _options, response) => {
        if (response.status === 401) {
          window.location.href = loginUrl(window.location.pathname);
        }
      },
    ],
  },
});
