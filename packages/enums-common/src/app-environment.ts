export const AppEnvironment = {
  DEV: "dev",
  STAGING: "staging",
  PRODUCTION: "production",
  PREVIEW: "preview",
} as const;

export type AppEnvironment =
  (typeof AppEnvironment)[keyof typeof AppEnvironment];

const APP_ENVIRONMENTS = Object.values(AppEnvironment);

export function parseAppEnvironment(
  environment: string,
): AppEnvironment | undefined {
  return APP_ENVIRONMENTS.find((value) => value === environment);
}
