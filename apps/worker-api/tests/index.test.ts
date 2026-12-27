import { AppEnvironment } from "@repo/enums-common";
import { errorHandler, requestIdMiddleware } from "@repo/hono-middleware";
import { env, exports } from "cloudflare:workers";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../src/app-env";
import app from "../src/index";

describe("worker-api root", () => {
  it("aborts pending downstream work and returns a correlated 504", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gateway = new Hono<AppEnv>().route("/", app);
    const cancelled = vi.fn<() => void>();
    gateway.get("/api/v1/slow", (c) => {
      c.get("deadlineSignal")?.addEventListener("abort", cancelled);
      return new Promise<Response>(() => {});
    });
    vi.useFakeTimers();
    try {
      const request = gateway.request("/api/v1/slow", {}, env);
      await vi.advanceTimersByTimeAsync(15_000);
      const response = await request;
      expect(response.status).toBe(504);
      expect(cancelled).toHaveBeenCalledOnce();
      expect(await response.json()).toEqual({
        error: "Gateway Timeout",
        requestId: response.headers.get("X-Request-Id"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps upstream exception details out of responses and logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gateway = new Hono<AppEnv>();
    gateway.use(requestIdMiddleware);
    gateway.onError(errorHandler);
    gateway.get("/", () => {
      throw new HTTPException(502, { message: "private upstream response" });
    });
    const response = await gateway.request("/", {}, env);
    const requestId = response.headers.get("X-Request-Id");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "Internal server error",
      requestId,
    });
    expect(log).toHaveBeenCalledExactlyOnceWith({ requestId, status: 502 });
  });

  it("GET / returns the current gateway version without caching the request id", async () => {
    const response = await exports.default.fetch(
      new Request("http://example.com/"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({
      message: "Worker API",
      version: env.CF_VERSION_METADATA.id,
    });
  });

  it("unknown path returns 404 with the requestId of its X-Request-Id header", async () => {
    const response = await exports.default.fetch(
      new Request("http://example.com/does-not-exist"),
    );

    expect(response.status).toBe(404);
    const body: unknown = await response.json();
    expect(body).toEqual({
      error: "Not Found",
      requestId: response.headers.get("X-Request-Id"),
    });
  });

  it("logs a thrown 5xx with the request id it returned", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const response = await app.request(
      "http://example.com/api/v1/health",
      {},
      { ...env, ENVIRONMENT: AppEnvironment.PRODUCTION, CORS_ORIGINS: "" },
    );

    expect(response.status).toBe(503);
    expect(consoleError).toHaveBeenCalledExactlyOnceWith({
      requestId: response.headers.get("X-Request-Id"),
      status: 503,
    });
  });

  it("renders a thrown 4xx without logging it", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const response = await app.request(
      "http://example.com/api/v1/health",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
      { ...env, CORS_ORIGINS: "https://app.example.com" },
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Forbidden",
      requestId: response.headers.get("X-Request-Id"),
    });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each([
    { environment: AppEnvironment.DEV, sent: true },
    { environment: AppEnvironment.STAGING, sent: false },
    { environment: AppEnvironment.PREVIEW, sent: false },
    { environment: AppEnvironment.PRODUCTION, sent: false },
  ])(
    "Server-Timing on API responses in $environment: $sent",
    async ({ environment, sent }) => {
      const response = await app.request(
        "http://example.com/api/v1/health",
        {},
        {
          ...env,
          ENVIRONMENT: environment,
          CORS_ORIGINS: "https://app.example.com",
        },
      );

      expect(response.status).toBe(200);
      expect(response.headers.has("Server-Timing")).toBe(sent);
    },
  );
});
