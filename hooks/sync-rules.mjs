import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const write = process.argv.includes("--write");
const targets = new Set(globSync(".cursor/rules/**/*.mdc"));
for (const file of globSync(".claude/rules/**/*.md")) {
  const target = file.replace(".claude/", ".cursor/") + "c";
  targets.delete(target);
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  const source = readFileSync(file, "utf8");
  const end = source.startsWith("---\n") ? source.indexOf("\n---\n", 3) + 5 : 0;
  if (end === 4) {
    throw new Error("Missing frontmatter terminator in " + file);
  }
  const frontmatter = source.slice(0, end);
  if (
    frontmatter &&
    !/^---\n(?:paths:\n(?:  - "[^"\n]+"\n)+)?---\n$/u.test(frontmatter)
  ) {
    throw new Error("Unsupported paths in " + file);
  }
  const paths = Array.from(
    frontmatter.matchAll(/^  - "(.+)"$/gmu),
    (match) => match[1],
  );
  const description = current
    .split("\n")
    .find((line) => line.startsWith("description:"));
  const header = [
    "---",
    ...(description ? [description] : []),
    "alwaysApply: " + String(paths.length === 0),
  ];
  if (paths.length) {
    header.push("globs: " + paths.join(","));
  }
  const body = source
    .slice(end)
    .replaceAll(
      /\[([^\]\n]+)\]\(((?:\.\.?\/)*[\w/-]+)\.md(?=[)#])/gu,
      (link, _label, path) => {
        const destination = resolve(dirname(file), String(path) + ".md");
        return destination.startsWith(resolve(".claude/rules") + sep)
          ? link.replace(".md]", ".mdc]") + "c"
          : link;
      },
    );
  const expected = [...header, "---", body].join("\n");
  if (current === expected) {
    continue;
  }
  if (write) {
    writeFileSync(target, expected);
  } else {
    console.error("Run pnpm rules:sync for " + target);
    process.exitCode = 1;
  }
}
for (const target of targets) {
  console.error("Orphan rule " + target);
  process.exitCode = 1;
}
