import type { ErrorEvent, EventHint } from "@sentry/react";

const sentryEventIds = new WeakMap<object, string>();
const sentryEventIdListeners = new Set<() => void>();

export function rememberSentryEventId(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent {
  const error = hint.originalException;
  if (event.event_id && typeof error === "object" && error !== null) {
    sentryEventIds.set(error, event.event_id);
    for (const listener of sentryEventIdListeners) {
      listener();
    }
  }
  return event;
}

export function subscribeToSentryEventIds(listener: () => void): () => void {
  sentryEventIdListeners.add(listener);
  return () => {
    sentryEventIdListeners.delete(listener);
  };
}

export function sentryEventId(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  return sentryEventIds.get(error);
}
