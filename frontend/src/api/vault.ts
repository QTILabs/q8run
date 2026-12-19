import { api, inWorkspace } from "./client";

export interface VaultKey {
  key: string;
}

export const vaultApi = {
  list: () => api.get(inWorkspace("vault")).json<{ keys: string[] }>(),

  store: (key: string, value: string) =>
    api
      .post(inWorkspace("vault"), { json: { key, value } })
      .json<{ status: string; key: string }>(),

  get: (key: string) =>
    api.get(inWorkspace(`vault/${key}`)).json<{ key: string; value: string }>(),

  delete: (key: string) =>
    api
      .delete(inWorkspace(`vault/${key}`))
      .json<{ status: string; key: string }>(),
};
