import { describe, expect, it } from "vitest";
import { ApiHealthStatus } from "#/enums/api-health-status";
import { resolveApiHealthStatus } from "#/hooks/use-api-health";

describe("resolveApiHealthStatus", () => {
  it.each([
    ["pending", "fetching", ApiHealthStatus.CHECKING],
    ["success", "idle", ApiHealthStatus.HEALTHY],
    ["success", "fetching", ApiHealthStatus.HEALTHY],
    ["error", "idle", ApiHealthStatus.UNHEALTHY],
    ["error", "fetching", ApiHealthStatus.CHECKING],
    ["pending", "paused", ApiHealthStatus.IDLE],
    ["success", "paused", ApiHealthStatus.IDLE],
    ["error", "paused", ApiHealthStatus.IDLE],
    ["pending", "idle", ApiHealthStatus.IDLE],
  ] as const)("%s while %s displays %s", (status, fetchStatus, expected) => {
    expect(resolveApiHealthStatus({ status, fetchStatus })).toBe(expected);
  });
});
