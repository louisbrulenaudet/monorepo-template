import type { HonoEnv } from "@repo/hono-middleware";

export type AppEnv = HonoEnv<Env> & {
  Variables: { allowedOrigin?: string; deadlineSignal?: AbortSignal };
};
