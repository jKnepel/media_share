import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const localesDir = path.resolve(__dirname, "src/i18n/locales");
const flagsDir = path.resolve(__dirname, "node_modules/flag-icons/flags/4x3");

// Provides "virtual:locale-flags": { <language code>: <flag image URL> }.
// Only the flags named by language.flag in the language files end up in the build.
function localeFlags(): Plugin {
  const id = "\0virtual:locale-flags";

  return {
    name: "locale-flags",
    resolveId(source) {
      return source === "virtual:locale-flags" ? id : null;
    },
    load(loadedId) {
      if (loadedId !== id) return null;

      const imports: string[] = [];
      const entries: string[] = [];
      for (const file of fs.readdirSync(localesDir).filter((name) => name.endsWith(".json")).sort()) {
        const filePath = path.join(localesDir, file);
        this.addWatchFile(filePath);

        const country = String(JSON.parse(fs.readFileSync(filePath, "utf8")).language?.flag ?? "")
          .trim()
          .toLowerCase();
        if (!country) continue;

        const flagPath = path.join(flagsDir, `${country}.svg`);
        if (!/^[a-z-]+$/.test(country) || !fs.existsSync(flagPath)) {
          this.error(`${file}: "flag" under "language" must be a country code such as "gb" or "de", or "" for no flag. Got "${country}".`);
        }

        imports.push(`import flag${imports.length} from ${JSON.stringify(flagPath)};`);
        entries.push(`${JSON.stringify(file.replace(/\.json$/, ""))}: flag${entries.length}`);
      }

      return `${imports.join("\n")}\nexport default { ${entries.join(", ")} };\n`;
    },
  };
}

export default defineConfig({
  plugins: [localeFlags(), react(), tailwindcss()],
  server: {
    port: 3000,
    proxy: {
      "/upload": "http://localhost:3001",
      "/media":  "http://localhost:3001",
      "/auth": "http://localhost:3001",
      "/health": "http://localhost:3001",
    },
  },
});
