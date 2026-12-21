import { isUnsafeHttpMethod, parseHttpMethod } from "@repo/enums-common";
import { defineMiddleware } from "hono/handler";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../app-env";

function isAllowedSecFetchSite(value: string | undefined): boolean {
  // "none" gives no proof of a first-party request. Require a trusted Origin.
  return value === "same-origin" || value === "same-site";
}

export const csrfMiddleware = defineMiddleware<AppEnv>(
  async function originGate(c, next) {
    const method = parseHttpMethod(c.req.method);
    if (method === undefined || !isUnsafeHttpMethod(method)) {
      return await next();
    }

    const originOk = c.get("allowedOrigin") !== undefined;
    const secFetchOk = isAllowedSecFetchSite(c.req.header("Sec-Fetch-Site"));

    if (!originOk && !secFetchOk) {
      throw new HTTPException(403, { message: "Forbidden" });
    }

    return await next();
  },
);
