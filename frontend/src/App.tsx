import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useIntl } from "react-intl";
import { UploadZone } from "./components/upload-zone";
import { MediaGrid } from "./components/media-grid";
import { LanguageMenu } from "./components/language-menu";
import { LoginScreen } from "./components/login-screen";
import { useMedia } from "./hooks/useMedia";
import { downloadAllUrl, downloadSelectedMedia, fetchSessionRole, login, logout, SessionRole } from "./lib/api";

// The password can be passed as "#pw=..." (preferred, never sent to the server
// or written to access logs) or as "?pw=...".
function readPasswordFromUrl(): string | null {
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("pw");
  return fromHash ?? new URLSearchParams(window.location.search).get("pw");
}

function removePasswordFromUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("pw");
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  hash.delete("pw");
  url.hash = hash.toString();
  window.history.replaceState({}, "", url.toString());
}

type Theme = "light" | "dark";

function readInitialTheme(): Theme {
  const stored = localStorage.getItem("media_share_theme");
  if (stored === "light" || stored === "dark") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

interface Props {
  locale: string;
  onLocaleChange: (locale: string) => void;
}

export default function App({ locale, onLocaleChange }: Props) {
  const intl = useIntl();
  const [isUnlocked, setIsUnlocked] = useState(
    () => sessionStorage.getItem("media_share_unlocked") === "true"
  );
  const [sessionRole, setSessionRole] = useState<SessionRole | null>(() => {
    const role = sessionStorage.getItem("media_share_role");
    return role === "admin" || role === "user" ? role : null;
  });
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [autoLoginError, setAutoLoginError] = useState<string | null>(null);
  const [selectedMediaUrls, setSelectedMediaUrls] = useState<string[]>([]);
  const [isAutoLoginPending, setIsAutoLoginPending] = useState(() => {
    return !sessionStorage.getItem("media_share_unlocked");
  });

  const {
    items,
    filteredItems,
    counts,
    total,
    hasMore,
    tab,
    sortMode,
    sortDirection,
    loading,
    loadingMore,
    error,
    refresh,
    loadMore,
    setTab,
    handleSortClick,
  } = useMedia(isUnlocked);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("media_share_theme", theme);
  }, [theme]);

  useEffect(() => {
    const password = readPasswordFromUrl();

    if (!password) {
      if (isUnlocked) {
        setIsAutoLoginPending(false);
        return;
      }

      fetchSessionRole()
        .then((role) => {
          if (!role) return;
          sessionStorage.setItem("media_share_unlocked", "true");
          sessionStorage.setItem("media_share_role", role);
          setSessionRole(role);
          setIsUnlocked(true);
        })
        .catch(() => {
          sessionStorage.removeItem("media_share_unlocked");
          sessionStorage.removeItem("media_share_role");
          setSessionRole(null);
          setIsUnlocked(false);
        })
        .finally(() => {
          setIsAutoLoginPending(false);
        });
      return;
    }

    removePasswordFromUrl();

    if (isUnlocked) {
      setIsAutoLoginPending(false);
      return;
    }

    login(password)
      .then((role) => {
        sessionStorage.setItem("media_share_unlocked", "true");
        sessionStorage.setItem("media_share_role", role);
        setSessionRole(role);
        setIsUnlocked(true);
      })
      .catch((e) => {
        setAutoLoginError(e instanceof Error ? e.message : intl.formatMessage({ id: "auth.autoLoginFailed" }));
      })
      .finally(() => {
        setIsAutoLoginPending(false);
      });
  }, [intl, isUnlocked]);

  async function handleLogin(pw: string) {
    const role = await login(pw);
    sessionStorage.setItem("media_share_unlocked", "true");
    sessionStorage.setItem("media_share_role", role);
    setSessionRole(role);
    setIsUnlocked(true);
  }

  function handleLogout() {
    logout();
    sessionStorage.removeItem("media_share_unlocked");
    sessionStorage.removeItem("media_share_role");
    setSessionRole(null);
    setIsUnlocked(false);
  }

  function toggleTheme() {
    setTheme((current) => current === "dark" ? "light" : "dark");
  }

  function handleSelectedMediaChange(url: string) {
    setSelectedMediaUrls((current) => (
      current.includes(url)
        ? current.filter((selectedUrl) => selectedUrl !== url)
        : [...current, url]
    ));
  }

  function handleSelectAllMedia() {
    setSelectedMediaUrls(filteredItems.map((file) => file.url));
  }

  function handleClearSelectedMedia() {
    setSelectedMediaUrls([]);
  }

  function handleDownloadSelectedMedia() {
    downloadSelectedMedia(selectedMediaUrls);
  }

  const title = intl.formatMessage({ id: "app.title" });

  useEffect(() => {
    document.title = title;
  }, [title]);

  const hasSelectedMedia = selectedMediaUrls.length > 0;

  if (isAutoLoginPending) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 font-ui bg-(--color-bg-1) text-(--color-text)">
        <p className="text-sm text-(--color-text-dim)">
          {intl.formatMessage({ id: "app.unlocking" })}
        </p>
      </div>
    );
  }

  if (!isUnlocked) {
    return <LoginScreen initialError={autoLoginError} onLogin={handleLogin} />;
  }

  return (
    <div className="min-h-screen flex flex-col font-ui bg-(--color-bg-1) text-(--color-text)">
      <header className="sticky top-0 z-50 border-b bg-(--color-bg-1) border-(--color-border)">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-base tracking-wider sm:text-lg sm:tracking-widest uppercase truncate text-(--color-text-dim)">
              {title}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-4 shrink-0">
            <LanguageMenu locale={locale} onLocaleChange={onLocaleChange} />

            <button
              onClick={toggleTheme}
              aria-label={intl.formatMessage(
                { id: "theme.switchTo" },
                {
                  theme: intl.formatMessage({
                    id: theme === "dark" ? "theme.light" : "theme.dark",
                  }),
                }
              )}
              className="h-8 text-xs px-2 sm:px-3 rounded border cursor-pointer
                         border-(--color-border-hi)
                         text-(--color-text-dim)
                         hover:bg-(--color-bg-2)
                         inline-flex items-center gap-1.5
                         transition-colors"
            >
              {theme === "light" ? (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              onClick={handleLogout}
              className="h-8 inline-flex items-center text-xs px-2 sm:px-3 rounded border cursor-pointer whitespace-nowrap
                         border-(--color-border-hi)
                         text-(--color-text-dim)
                         hover:bg-(--color-bg-2)
                         transition-colors"
            >
              {intl.formatMessage({ id: "common.signOut" })}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto w-full px-6 pb-20 flex flex-col gap-14">
        <section className="pt-5">
          <p className="mt-8 text-xs font-semibold tracking-[0.14em] uppercase whitespace-pre-line text-center text-(--color-text-dim)">
            {intl.formatMessage({ id: "intro.text" })}
          </p>
        </section>

        <section>
          <h2 className="text-xs font-semibold tracking-[0.14em] uppercase mb-5 text-(--color-text-dim)">
            {intl.formatMessage({ id: "sections.upload" })}
          </h2>
          <UploadZone onSuccess={() => refresh()} />
        </section>

        <section>
          <div className="flex flex-col gap-3 mb-5 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-xs font-semibold tracking-[0.14em] uppercase whitespace-nowrap text-(--color-text-dim)">
              {intl.formatMessage({ id: "sections.library" })}
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              {sessionRole === "admin" && !hasSelectedMedia && (
                <a
                  href={downloadAllUrl()}
                  className="inline-flex h-8 items-center whitespace-nowrap text-xs px-2.5 rounded border
                             border-(--color-border-hi)
                             text-(--color-text-dim)
                             hover:text-(--color-text)
                             hover:bg-(--color-bg-2)
                             transition-colors no-underline"
                >
                  {intl.formatMessage({ id: "library.downloadAll" })}
                </a>
              )}

              {!hasSelectedMedia && filteredItems.length > 0 && (
                <button
                  onClick={handleSelectAllMedia}
                  className="inline-flex h-8 items-center whitespace-nowrap text-xs px-2.5 rounded border cursor-pointer
                             border-(--color-border-hi)
                             text-(--color-text-dim)
                             hover:text-(--color-text)
                             hover:bg-(--color-bg-2)
                             transition-colors"
                >
                  {intl.formatMessage({ id: "library.markAll" })}
                </button>
              )}

              {hasSelectedMedia && (
                <>
                  <button
                    onClick={handleDownloadSelectedMedia}
                    className="inline-flex h-8 items-center whitespace-nowrap text-xs px-2.5 rounded border cursor-pointer
                               border-(--color-border-hi)
                               text-(--color-text-dim)
                               hover:text-(--color-text)
                               hover:bg-(--color-bg-2)
                               transition-colors"
                  >
                    {intl.formatMessage({ id: "library.downloadMedia" }, { count: selectedMediaUrls.length })}
                  </button>

                  <button
                    onClick={handleClearSelectedMedia}
                    className="inline-flex h-8 items-center whitespace-nowrap text-xs px-2.5 rounded border cursor-pointer
                               border-(--color-border-hi)
                               text-(--color-text-dim)
                               hover:text-(--color-text)
                               hover:bg-(--color-bg-2)
                               transition-colors"
                  >
                    {intl.formatMessage({ id: "library.unmarkAll" })}
                  </button>
                </>
              )}

              <button
                onClick={refresh}
                className="inline-flex h-8 items-center whitespace-nowrap text-xs px-2.5 rounded border cursor-pointer
                           border-(--color-border-hi)
                           text-(--color-text-dim)
                           hover:bg-(--color-bg-2)
                           transition-colors"
              >
                {intl.formatMessage({ id: "common.refresh" })}
              </button>
            </div>
          </div>

          <MediaGrid
            items={items}
            counts={counts}
            total={total}
            tab={tab}
            sortMode={sortMode}
            sortDirection={sortDirection}
            loading={loading}
            loadingMore={loadingMore}
            hasMore={hasMore}
            error={error}
            selectedMediaUrls={selectedMediaUrls}
            onTabChange={setTab}
            onSortClick={handleSortClick}
            onLoadMore={loadMore}
            onDeleted={refresh}
            onSelectedMediaChange={handleSelectedMediaChange}
          />
        </section>
      </main>
    </div>
  );
}
