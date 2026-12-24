import { execFile } from "node:child_process";

/**
 * Synchronous stdin pipes can stall at EOF in a network-restricted sandbox.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd: string; env?: NodeJS.ProcessEnv; input: string }} options
 * @returns {Promise<{ status: number; stdout: string; stderr: string }>}
 */
export function execWithInput(command, args, { cwd, env, input }) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      { cwd, env },
      (error, stdout, stderr) => {
        const status = error ? error.code : 0;
        if (typeof status !== "number") {
          reject(error ?? new Error("Missing exit code"));
          return;
        }
        resolve({ status, stdout, stderr });
      },
    );
    child.stdin?.on("error", reject).end(input);
  });
}
