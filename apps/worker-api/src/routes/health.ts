import type { HealthResponse } from "@repo/dtos-common/api";
import { CorsExposedHeader } from "@repo/enums-common";
import { Hono } from "hono";
import type { AppEnv } from "../app-env";
import { version } from "../../package.json";

const health = new Hono<AppEnv>();

health.get("/", (c) => {
  const payload: HealthResponse = { status: "ok", version };
  return c.json(payload, 200, {
    "Cache-Control": "no-store",
    [CorsExposedHeader.X_WORKER_VERSION_ID]: c.env.CF_VERSION_METADATA.id,
  });
});

export default health;
