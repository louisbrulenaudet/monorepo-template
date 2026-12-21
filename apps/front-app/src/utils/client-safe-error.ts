import { FetchApiError, ResponseSchemaError } from "#/utils/fetch-api";

export type ClientSafeErrorDetails = {
  message: string;
  requestId: string | null;
};

const GENERIC_MESSAGE =
  "Something unexpected happened. Try refreshing the page.";
const REQUEST_FAILED_MESSAGE =
  "The request failed. Try again, or quote the request id if it keeps happening.";

// Upstream error messages can contain sensitive data.
export function getClientSafeErrorDetails(
  error: unknown,
): ClientSafeErrorDetails {
  if (error instanceof FetchApiError || error instanceof ResponseSchemaError) {
    return {
      message: REQUEST_FAILED_MESSAGE,
      requestId: error.requestId,
    };
  }

  return {
    message: GENERIC_MESSAGE,
    requestId: null,
  };
}
