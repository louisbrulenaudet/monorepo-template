import {
  CancelledError,
  MutationCache,
  QueryCache,
  QueryClient,
} from "@tanstack/react-query";
import { captureClientError } from "#/config/sentry";
import { FetchApiError } from "#/utils/fetch-api";

/** @internal */
export function createQueryClient(
  reportError: (error: unknown) => void,
): QueryClient {
  // The gateway already reports 5xx responses to Sentry. We expect 4xx responses.
  const reportUnexpectedError = (error: unknown): void => {
    if (error instanceof FetchApiError || error instanceof CancelledError) {
      return;
    }
    reportError(error);
  };

  return new QueryClient({
    queryCache: new QueryCache({ onError: reportUnexpectedError }),
    mutationCache: new MutationCache({ onError: reportUnexpectedError }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: false,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export const queryClient = createQueryClient(captureClientError);
