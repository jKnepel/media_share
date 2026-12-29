import { createIntl, createIntlCache } from "react-intl";
import flagUrls from "virtual:locale-flags";

type Messages = Record<string, string>;
interface MessageTree {
  [key: string]: string | MessageTree;
}

// { "auth": { "signIn": "..." } } -> { "auth.signIn": "..." }
function flatten(tree: MessageTree, prefix = "", result: Messages = {}): Messages {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") result[prefix + key] = value;
    else flatten(value, `${prefix}${key}.`, result);
  }
  return result;
}

// Every JSON file in ./locales is one language, named after its language code
// (en.json, pt-BR.json, ...). Adding or deleting a file adds or removes the language.
// The files group their texts by area; the code addresses them as "area.name".
const catalogs: Record<string, Messages> = {};
for (const [file, tree] of Object.entries(
  import.meta.glob<MessageTree>("./locales/*.json", { eager: true, import: "default" })
)) {
  catalogs[file.replace(/^.*\/|\.json$/g, "")] = flatten(tree);
}

export const availableLocales = Object.keys(catalogs).sort();
if (availableLocales.length === 0) {
  throw new Error("No language files found in src/i18n/locales.");
}

// Finds the available language for a code, ignoring case and falling back
// from a regional code to its base language (de-AT -> de).
function matchLocale(code: string | null | undefined): string | null {
  if (!code) return null;
  const wanted = code.trim().toLowerCase();
  const find = (value: string) => availableLocales.find((entry) => entry.toLowerCase() === value);
  return find(wanted) ?? find(wanted.split("-")[0]) ?? null;
}

/** Language for first-time visitors when neither the setting nor the browser gives a match. */
export const fallbackLocale =
  matchLocale(import.meta.env.VITE_DEFAULT_LOCALE) ?? matchLocale("en") ?? availableLocales[0];

// Order: the visitor's own choice, VITE_DEFAULT_LOCALE, the browser languages, then the fallback.
export function getInitialLocale(): string {
  const stored = matchLocale(localStorage.getItem("media_share_locale")); // set by the language menu
  if (stored) return stored;

  const configured = matchLocale(import.meta.env.VITE_DEFAULT_LOCALE);
  if (configured) return configured;

  for (const language of navigator.languages ?? [navigator.language]) {
    const match = matchLocale(language);
    if (match) return match;
  }
  return fallbackLocale;
}

export function getMessages(nextLocale: string): Messages {
  return catalogs[nextLocale];
}

/** The language's own name, e.g. "Deutsch" for "de". */
export function localeName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    // Unknown code: show it as it is.
  }
  return code;
}

// A text missing from the language file is shown as its key. Warn once per key.
const reportedKeys = new Set<string>();
export function handleIntlError(error: { code: string; message: string; descriptor?: { id?: string } }) {
  if (error.code !== "MISSING_TRANSLATION") {
    console.error(error);
    return;
  }

  const key = `${locale}/${error.descriptor?.id}`;
  if (reportedKeys.has(key)) return;
  reportedKeys.add(key);
  console.warn(`Missing text "${error.descriptor?.id}" in src/i18n/locales/${locale}.json, showing the key instead.`);
}

/** Flag image for the country code a language file sets as "language.flag", or null without one. */
export function localeFlagUrl(code: string): string | null {
  return flagUrls[code] ?? null;
}

const cache = createIntlCache();

export let locale = getInitialLocale();
export let messages = getMessages(locale);
export let intl = createIntl({ locale, messages, onError: handleIntlError }, cache);
document.documentElement.lang = locale;

export function setIntlLocale(nextLocale: string) {
  locale = nextLocale;
  messages = getMessages(nextLocale);
  intl = createIntl({ locale, messages, onError: handleIntlError }, cache);
  document.documentElement.lang = nextLocale;
  localStorage.setItem("media_share_locale", nextLocale);
}
