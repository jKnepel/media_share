import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { useIntl } from "react-intl";
import { availableLocales, localeFlagUrl, localeName } from "../i18n/messages";

interface Props {
  locale: string;
  onLocaleChange: (locale: string) => void;
}

function Flag({ code }: { code: string }) {
  const url = localeFlagUrl(code);
  if (!url) return null;
  return <img src={url} alt="" className="h-3 w-4 shrink-0 rounded-[2px] object-cover" />;
}

/** Language picker with flag images. Lists every file in src/i18n/locales. */
export function LanguageMenu({ locale, onLocaleChange }: Props) {
  const intl = useIntl();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;

    function closeOnOutsideClick(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }

    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  function openMenu() {
    setActiveIndex(Math.max(0, availableLocales.indexOf(locale)));
    setOpen(true);
  }

  function choose(code: string) {
    setOpen(false);
    buttonRef.current?.focus();
    if (code !== locale) onLocaleChange(code);
  }

  function handleKeyDown(event: KeyboardEvent) {
    const last = availableLocales.length - 1;

    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        openMenu();
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index === last ? 0 : index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index === 0 ? last : index - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(last);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(availableLocales[activeIndex]);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  if (availableLocales.length < 2) return null;

  return (
    <div ref={rootRef} className="relative" onKeyDown={handleKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${intl.formatMessage({ id: "language.label" })}: ${localeName(locale)}`}
        className="h-8 text-xs px-2 sm:px-3 rounded border cursor-pointer
                   border-(--color-border-hi)
                   text-(--color-text-dim)
                   hover:bg-(--color-bg-2)
                   inline-flex items-center gap-1.5 whitespace-nowrap
                   transition-colors"
      >
        <Flag code={locale} />
        {/* On narrow screens the flag alone identifies the language. */}
        <span className={localeFlagUrl(locale) ? "hidden sm:inline" : ""}>{localeName(locale)}</span>
        <ChevronDown className={`h-3 w-3 ${localeFlagUrl(locale) ? "hidden sm:block" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={intl.formatMessage({ id: "language.label" })}
          aria-activedescendant={`language-option-${availableLocales[activeIndex]}`}
          // w-max: as wide as the longest name, growing to the left of the button.
          className="absolute right-0 top-full z-50 mt-1 w-max min-w-full max-w-[calc(100vw-2rem)]
                     max-h-72 overflow-y-auto overflow-x-hidden rounded border py-1
                     border-(--color-border-hi)
                     bg-(--color-bg-1)
                     shadow-lg"
        >
          {availableLocales.map((code, index) => (
            <li
              key={code}
              id={`language-option-${code}`}
              role="option"
              lang={code}
              aria-selected={code === locale}
              onClick={() => choose(code)}
              onMouseEnter={() => setActiveIndex(index)}
              className={`flex items-center gap-2 whitespace-nowrap px-3 py-2 sm:py-1.5 text-xs cursor-pointer
                          ${code === locale ? "text-(--color-text)" : "text-(--color-text-dim)"}
                          ${index === activeIndex ? "bg-(--color-bg-2)" : ""}`}
            >
              <Flag code={code} />
              <span>{localeName(code)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
