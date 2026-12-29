/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_DEFAULT_LOCALE?: string;
}

/** Flag image URL per language code, built from "language.flag" in the language files. */
declare module "virtual:locale-flags" {
  const flags: Record<string, string>;
  export default flags;
}
