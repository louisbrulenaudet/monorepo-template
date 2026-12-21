import { useQuery } from "@tanstack/react-query";
import { ApiHealthStatus } from "#/enums/api-health-status";
import { healthQueryOptions } from "#/services/worker-api/health-query-options";

/** @internal */
export function resolveApiHealthStatus({
  isFetching,
  isPaused,
  isSuccess,
  isError,
}: {
  isFetching: boolean;
  isPaused: boolean;
  isSuccess: boolean;
  isError: boolean;
}): ApiHealthStatus {
  if (isPaused) {
    return ApiHealthStatus.IDLE;
  }

  if (isFetching && !isSuccess) {
    return ApiHealthStatus.CHECKING;
  }

  if (isSuccess) {
    return ApiHealthStatus.HEALTHY;
  }

  if (isError) {
    return ApiHealthStatus.UNHEALTHY;
  }

  return ApiHealthStatus.IDLE;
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
