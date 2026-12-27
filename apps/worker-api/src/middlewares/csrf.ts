import { isUnsafeHttpMethod } from "@repo/enums-common";
import { defineMiddleware } from "hono/handler";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../app-env";

export const csrfMiddleware = defineMiddleware<AppEnv>(
  async function originGate(c, next) {
    if (!isUnsafeHttpMethod(c.req.method)) {
      return await next();
    }

    const sameOriginFallback =
      c.req.header("Origin") === undefined &&
      c.req.header("Sec-Fetch-Site") === "same-origin";
    if (c.get("allowedOrigin") === undefined && !sameOriginFallback) {
      throw new HTTPException(403, { message: "Forbidden" });
    }

    return await next();
  },
);
