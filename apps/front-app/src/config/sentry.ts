import type { AnyRouter } from "@tanstack/react-router";
import type { RootOptions } from "react-dom/client";
import { AppEnvironment } from "@repo/enums-common";
import {
  type Breadcrumb,
  captureException,
  init,
  reactErrorHandler,
} from "@sentry/react";
import { apiBaseUrl, appEnvironment } from "#/config/env";
import { rememberSentryEventId } from "#/config/sentry-event-ids";
import { ResponseSchemaError } from "#/utils/fetch-api";
import { version } from "../../package.json";

// Keep in sync with packages/hono-middleware/src/sentry.ts.
const FULL_TRACING_ENVIRONMENTS = new Set<AppEnvironment>([
  AppEnvironment.DEV,
  AppEnvironment.PREVIEW,
]);
const SAMPLED_TRACES_RATE = 0.01;
const URL_BREADCRUMB_KEYS = ["url", "from", "to"] as const;

function stripSearchAndHash(url: string): string {
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
}

// Console text and query strings can carry sensitive user data.
function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === "console") {
    return null;
  }
  const { data } = breadcrumb;
  if (data) {
    for (const key of URL_BREADCRUMB_KEYS) {
      const value: unknown = data[key];
      if (typeof value === "string") {
        data[key] = stripSearchAndHash(value);
      }
    }
  }
  return breadcrumb;
}

// `undefined` keeps React's default console reporting when Sentry is off.
export function initSentry(): RootOptions | undefined {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) {
    return undefined;
  }

  init({
    dsn,
    environment: appEnvironment,
    release: `front-app@${version}`,
    tracesSampleRate: FULL_TRACING_ENVIRONMENTS.has(appEnvironment)
      ? 1
      : SAMPLED_TRACES_RATE,
    ...(apiBaseUrl ? { tracePropagationTargets: [apiBaseUrl] } : {}),
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: rememberSentryEventId,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
  });

  const reportReactError = reactErrorHandler();

  const reportRootError: NonNullable<RootOptions["onUncaughtError"]> = (
    error,
    { componentStack },
  ) => reportReactError(error, { componentStack: componentStack ?? null });

  return {
    onUncaughtError: reportRootError,
    onCaughtError: reportRootError,
    onRecoverableError: reportReactError,
  };
}

// Keep tracing out of the initial bundle while retaining the navigation start time.
export async function startSentryTracing(router: AnyRouter): Promise<void> {
  if (!import.meta.env.VITE_SENTRY_DSN) {
    return;
  }
  const { addRouterTracing } = await import("#/config/sentry-tracing");
  addRouterTracing(router);
}

export function captureClientError(error: unknown): void {
  if (!import.meta.env.VITE_SENTRY_DSN) {
    if (import.meta.env.DEV) {
      console.error(error);
    }
    return;
  }
  if (error instanceof ResponseSchemaError && error.requestId) {
    captureException(error, { tags: { request_id: error.requestId } });
    return;
  }
  captureException(error);
}
