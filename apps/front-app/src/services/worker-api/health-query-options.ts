import { queryOptions } from "@tanstack/react-query";
import { getHealth } from "./health";

export const healthQueryOptions = queryOptions({
  queryKey: ["worker-api", "health"] as const,
  // The interactive probe reports slow connections before the gateway's 15 s deadline.
  queryFn: ({ signal }) => getHealth({ signal, timeoutMs: 6000 }),
});
