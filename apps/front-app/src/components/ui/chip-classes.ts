import { cx } from "#/utils/cx";

const BASE =
  "rounded-xs border border-dashed px-1.5 py-0.5 font-mono text-micro/none";

const TONES = {
  success: "border-success/40 text-success",
  danger: "border-danger/40 text-danger",
};

export function chipClasses(tone: keyof typeof TONES): string {
  return cx(BASE, TONES[tone]);
}
