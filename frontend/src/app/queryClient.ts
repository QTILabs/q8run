import { QueryClient } from "@tanstack/solid-query";

/** One client for the whole app. `ky` already retries transient failures. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
      },
    },
  });
}
