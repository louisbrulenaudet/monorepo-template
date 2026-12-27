import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { ApiHealthStatus } from "#/enums/api-health-status";
import { healthQueryOptions } from "#/services/worker-api/health-query-options";

/** @internal */
export function resolveApiHealthStatus({
  status,
  fetchStatus,
}: Pick<UseQueryResult, "status" | "fetchStatus">): ApiHealthStatus {
  if (fetchStatus === "paused") {
    return ApiHealthStatus.IDLE;
  }

  if (status === "success") {
    return ApiHealthStatus.HEALTHY;
  }

  if (fetchStatus === "fetching") {
    return ApiHealthStatus.CHECKING;
  }

  return status === "error" ? ApiHealthStatus.UNHEALTHY : ApiHealthStatus.IDLE;
}

export function useApiHealth() {
  const query = useQuery(healthQueryOptions);
  const { refetch } = query;

  return {
    status: resolveApiHealthStatus(query),
    probe: query.data,
    error: query.error,
    isFetching: query.isFetching,
    updatedAt: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
    refetch: () => void refetch({ cancelRefetch: false }),
  };
}
