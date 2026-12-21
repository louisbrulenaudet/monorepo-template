import type { Context } from "hono";
import {
  CORS_ALLOWED_HEADERS,
  CORS_ALLOWED_HTTP_METHODS,
  CORS_EXPOSED_HEADERS,
} from "@repo/enums-common";
import { cors } from "hono/cors";
import { defineMiddleware } from "hono/handler";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../app-env";
import { isAllowedCorsOrigin, resolveCorsOrigins } from "./cors-origins";

const options = {
  allowHeaders: [...CORS_ALLOWED_HEADERS],
  allowMethods: [...CORS_ALLOWED_HTTP_METHODS],
  exposeHeaders: [...CORS_EXPOSED_HEADERS],
  maxAge: 600,
};
const permissive = cors({ ...options, origin: "*" });
const restricted = cors({
  ...options,
  origin: (_, c: Context<AppEnv>) => c.get("allowedOrigin"),
});

export const corsMiddleware = defineMiddleware<AppEnv>(
  async function envCors(c, next) {
    const resolution = resolveCorsOrigins(
      c.env.ENVIRONMENT,
      c.env.CORS_ORIGINS,
    );
    if (!resolution.ok) {
      throw new HTTPException(503, { message: "Service Unavailable" });
    }

    const origin = c.req.header("Origin");
    if (
      origin !== undefined &&
      (resolution.origins === null ||
        isAllowedCorsOrigin(origin, resolution.origins))
    ) {
      c.set("allowedOrigin", origin);
    }
    return resolution.origins === null
      ? permissive(c, next)
      : restricted(c, next);
  },
);
