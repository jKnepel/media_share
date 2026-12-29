// Fails when the language files in src/i18n/locales do not all have the same keys,
// or when a file's keys are not in alphabetical order within their group.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/i18n/locales");
const files = fs.readdirSync(dir).filter((file) => file.endsWith(".json")).sort();

// Returns the keys as "group.name" paths and reports unsorted groups.
function readKeys(tree, prefix, problems) {
  const names = Object.keys(tree);
  const unsorted = names.find((name, position) => position > 0 && names[position - 1] > name);
  if (unsorted) problems.push(`"${prefix}${unsorted}" is not in alphabetical order`);

  return names.flatMap((name) =>
    typeof tree[name] === "string" ? [prefix + name] : readKeys(tree[name], `${prefix}${name}.`, problems)
  );
}

const problems = files.map(() => []);
const keys = files.map((file, index) =>
  readKeys(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")), "", problems[index])
);
const allKeys = [...new Set(keys.flat())].sort();

let failed = files.length === 0;
if (failed) console.error("No language files found.");

files.forEach((file, index) => {
  const missing = allKeys.filter((key) => !keys[index].includes(key));
  if (missing.length > 0) problems[index].push(`missing: ${missing.join(", ")}`);

  problems[index].forEach((problem) => {
    failed = true;
    console.error(`${file}: ${problem}`);
  });
});

if (failed) process.exit(1);
console.log(`${files.length} language files, ${allKeys.length} keys each.`);
