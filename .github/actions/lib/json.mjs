import { readFileSync } from "node:fs";

/**
 * @param {string} file
 * @returns {unknown}
 */
export function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @param {string} label
 */
export function object(value, label) {
  if (!isObject(value)) {
    throw new Error(`Expected a JSON object in ${label}`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {unknown[]}
 */
export function array(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`Expected an array in ${label}`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {...string} keys
 * @returns {unknown}
 */
export function prop(value, ...keys) {
  let current = value;
  for (const key of keys) {
    if (!isObject(current)) {
      return undefined;
    }
    current = current[key];
  }
  return current;
}
