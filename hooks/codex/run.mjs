#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { handleEvent } from "./events.mjs";

const { status, stdout, stderr } = await handleEvent(readFileSync(0, "utf8"));
if (stderr) {
  writeFileSync(2, stderr);
}
if (stdout) {
  writeFileSync(1, stdout);
}
process.exitCode = status;
