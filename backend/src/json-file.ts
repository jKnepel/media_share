import fs from "fs";

/** Writes JSON via a temporary file so a crash never leaves a half-written file behind. */
export function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
