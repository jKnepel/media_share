import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { useIntl } from "react-intl";
import {
  deleteMedia,
  MediaCounts,
  MediaFile,
  MediaSortDirection,
  MediaSortMode,
  MediaTypeFilter,
  mediaUrl,
} from "../lib/api";
import { formatBytes } from "../lib/format";

interface Props {
  items: MediaFile[];
  counts: MediaCounts;
  total: number;
  tab: MediaTypeFilter;
  sortMode: MediaSortMode;
  sortDirection: MediaSortDirection;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  selectedMediaUrls: string[];
  onTabChange: (tab: MediaTypeFilter) => void;
  onSortClick: (mode: MediaSortMode) => void;
  onLoadMore: () => void;
  onDeleted: () => void;
  onSelectedMediaChange: (url: string) => void;
}

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, {
    month: "short", day: "numeric", year: "numeric",
  });
}

export function MediaGrid({
  items,
  counts,
  total,
  tab,
  sortMode,
  sortDirection,
  loading,
  loadingMore,
  hasMore,
  error,
  selectedMediaUrls,
  onTabChange,
  onSortClick,
  onLoadMore,
  onDeleted,
  onSelectedMediaChange,
}: Props) {
  const intl = useIntl();
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const longPressTimeoutRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const [lightbox, setLightbox] = useState<MediaFile | null>(null);
  const [lightboxMediaLoading, setLightboxMediaLoading] = useState(false);
  // Files the server could not make a thumbnail or preview for.
  const [failedThumbnails, setFailedThumbnails] = useState<Set<string>>(new Set());
  const [failedPreviews, setFailedPreviews] = useState<Set<string>>(new Set());
  const lightboxIndex = lightbox ? items.findIndex((file) => file.url === lightbox.url) : -1;
  const currentLightbox = lightboxIndex >= 0 ? items[lightboxIndex] : lightbox;
  const currentLightboxUrl = currentLightbox?.url;
  // The lightbox shows the reduced preview when there is one; downloads use the original.
  const lightboxImageUrl = currentLightbox
    ? (!failedPreviews.has(currentLightbox.url) && currentLightbox.previewUrl) || currentLightbox.url
    : undefined;
  const canNavigatePrevious = lightboxIndex > 0;
  const canNavigateNext = lightboxIndex >= 0 && lightboxIndex < items.length - 1;

  const isVideo = (f: MediaFile) => f.type === "videos" || f.url.includes("/videos/");
  const mediaKey = (file: MediaFile) => file.url;

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || loading || loadingMore || !hasMore) return;

    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) onLoadMore();
    }, { rootMargin: "800px 0px" });

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, onLoadMore]);

  const tabLabel: Record<MediaTypeFilter, string> = {
    all: intl.formatMessage({ id: "library.all" }, { count: counts.all }),
    images: intl.formatMessage({ id: "library.images" }, { count: counts.images }),
    videos: intl.formatMessage({ id: "library.videos" }, { count: counts.videos }),
  };

  const sortLabel: Record<MediaSortMode, string> = {
    timestamp: intl.formatMessage({ id: "library.sort.time" }),
    name: intl.formatMessage({ id: "library.sort.name" }),
    size: intl.formatMessage({ id: "library.sort.size" }),
  };

  function navigateLightbox(direction: -1 | 1) {
    if ((direction === -1 && !canNavigatePrevious) || (direction === 1 && !canNavigateNext)) return;

    const nextIndex = lightboxIndex + direction;
    setLightbox(items[nextIndex]);
  }

  function clearLongPressTimer() {
    if (!longPressTimeoutRef.current) return;
    window.clearTimeout(longPressTimeoutRef.current);
    longPressTimeoutRef.current = null;
  }

  function startLongPress(file: MediaFile) {
    clearLongPressTimer();
    longPressTriggeredRef.current = false;
    longPressTimeoutRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      onSelectedMediaChange(mediaKey(file));
      longPressTimeoutRef.current = null;
    }, 500);
  }

  function handleMediaClick(file: MediaFile) {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }

    setLightbox(file);
  }

  useEffect(() => {
    if (!lightbox) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setLightbox(null);
        return;
      }

      if (event.key === "ArrowLeft" && canNavigatePrevious) {
        event.preventDefault();
        setLightbox(items[lightboxIndex - 1]);
      }

      if (event.key === "ArrowRight" && canNavigateNext) {
        event.preventDefault();
        setLightbox(items[lightboxIndex + 1]);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [canNavigateNext, canNavigatePrevious, lightbox, lightboxIndex, items]);

  useEffect(() => {
    setLightboxMediaLoading(Boolean(currentLightboxUrl));
  }, [currentLightboxUrl]);

  useEffect(() => {
    return () => clearLongPressTimer();
  }, []);

  async function handleDelete(file: MediaFile) {
    if (!window.confirm(intl.formatMessage({ id: "library.deleteConfirm" }, { filename: file.filename }))) return;

    try {
      await deleteMedia(file.url);
      setLightbox(null);
      onDeleted();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : intl.formatMessage({ id: "errors.deleteFailed" }));
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center gap-4 py-16 text-(--color-text)">
        <div className="w-6 h-6 rounded-full border-2 border-(--color-border-hi) border-t-(--color-bg-3) animate-spin" />
        <p className="text-sm text-(--color-text-dim)">{intl.formatMessage({ id: "library.loading" })}</p>
      </div>
    );
  }

  if (error && items.length === 0) {
    return (
      <div className="px-5 py-4 rounded text-sm mt-5 font-mono
                      bg-red-950/40 border border-red-900
                      text-(--color-danger)">
        {error}
      </div>
    );
  }

  return (
    <section>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 p-1 rounded w-fit bg-(--color-bg) border border-(--color-border)">
          {(["all", "images", "videos"] as MediaTypeFilter[]).map((t) => (
            <button
              key={t}
              onClick={() => onTabChange(t)}
              className={`px-3.5 py-1.5 rounded text-xs tracking-wide transition-colors cursor-pointer
                ${tab === t
                  ? "bg-(--color-bg-3) text-(--color-text-dim) font-semibold"
                  : "text-(--color-text) hover:bg-(--color-bg)"
                }`}
            >
              {tabLabel[t]}
            </button>
          ))}
        </div>

        <div className="flex gap-1 p-1 rounded w-fit bg-(--color-bg) border border-(--color-border)">
          {(["timestamp", "name", "size"] as MediaSortMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => onSortClick(mode)}
              className={`px-3.5 py-1.5 rounded text-xs tracking-wide transition-colors cursor-pointer
                inline-flex items-center gap-1.5
                ${sortMode === mode
                  ? "bg-(--color-bg-3) text-(--color-text-dim) font-semibold"
                  : "text-(--color-text) hover:text-(--color-text)"
                }`}
            >
              {sortMode === mode && (
                sortDirection === "asc"
                  ? <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  : <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {sortLabel[mode]}
            </button>
          ))}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="py-16 text-center text-sm font-mono text-(--color-text-dim)">
          {intl.formatMessage(
            { id: "library.empty" },
            {
              type: intl.formatMessage({
                id: tab === "all" ? "library.type.media" : tab === "images" ? "library.type.images" : "library.type.videos",
              }),
            }
          )}
        </div>
      ) : (
        <>
          <div className="mt-5 grid gap-3 grid-cols-[repeat(auto-fill,minmax(200px,1fr))]">
            {items.map((file) => {
              const isSelected = selectedMediaUrls.includes(mediaKey(file));

              return (
              <div
                key={`${file.type}-${file.filename}`}
                onPointerDown={() => startLongPress(file)}
                onPointerUp={clearLongPressTimer}
                onPointerLeave={clearLongPressTimer}
                onPointerCancel={clearLongPressTimer}
                onContextMenu={(event) => event.preventDefault()}
                onClick={() => handleMediaClick(file)}
                className={`relative rounded-lg overflow-hidden cursor-pointer select-none
                           bg-(--color-bg)
                           border ${isSelected ? "border-(--color-accent) ring-2 ring-(--color-accent)" : "border-(--color-border)"}
                           hover:border-(--color-border-hi)
                           transition-all hover:-translate-y-0.5`}
              >
                <button
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerUp={(event) => event.stopPropagation()}
                  onPointerCancel={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectedMediaChange(mediaKey(file));
                  }}
                  aria-label={intl.formatMessage({ id: isSelected ? "library.unmarkMedia" : "library.markMedia" })}
                  className={`absolute right-2 top-2 z-10 grid h-6 w-6 place-items-center rounded-full
                             border border-white/70 bg-black/35 text-white shadow-[0_1px_6px_rgba(0,0,0,0.45)]
                             transition-colors hover:border-white ${isSelected ? "text-(--color-accent)" : ""}`}
                >
                  {isSelected && <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />}
                </button>

                <div className="relative w-full aspect-4/3 overflow-hidden bg-(--color-bg-1)">
                  {failedThumbnails.has(file.url) ? (
                    <div className="w-full h-full bg-(--color-bg-2)" />
                  ) : (
                    <img
                      src={mediaUrl(file.thumbnailUrl)}
                      alt={file.filename}
                      loading="lazy"
                      decoding="async"
                      onError={() => setFailedThumbnails((current) => new Set(current).add(file.url))}
                      className="w-full h-full object-contain"
                    />
                  )}
                </div>

                <div className="px-3 py-2.5 flex flex-col gap-0.5">
                  <span className="text-xs font-medium truncate" title={file.filename}>
                    {file.filename}
                  </span>
                  <span className="text-xs font-mono text-(--color-text)">
                    {formatBytes(file.size)} - {formatDate(file.createdAt, intl.locale)}
                  </span>
                </div>
              </div>
              );
            })}
          </div>

          <div ref={loadMoreRef} className="min-h-16 flex items-center justify-center">
            {loadingMore ? (
              <div className="flex items-center gap-3 py-6 text-sm text-(--color-text)">
                <div className="w-5 h-5 rounded-full border-2 border-(--color-border-hi) border-t-(--color-bg-3) animate-spin" />
                {intl.formatMessage({ id: "library.loadingMore" })}
              </div>
            ) : hasMore ? (
              <button
                onClick={onLoadMore}
                className="px-4 py-2 rounded text-sm font-semibold
                           bg-(--color-bg)
                           border border-(--color-border)
                           text-(--color-text)
                           hover:text-(--color-text)
                           hover:border-(--color-border-hi)
                           transition-colors"
              >
                {intl.formatMessage({ id: "library.loadMore" })}
              </button>
            ) : (
              <span className="py-6 text-xs font-mono text-(--color-text-dim)">
                {intl.formatMessage({ id: "library.loadedCount" }, { count: total })}
              </span>
            )}
          </div>
        </>
      )}

      {error && items.length > 0 && (
        <div className="px-5 py-4 rounded text-sm mt-5 font-mono
                        bg-red-950/40 border border-red-900
                        text-(--color-danger)">
          {error}
        </div>
      )}

      {currentLightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/75 backdrop-blur-md"
          onClick={() => setLightbox(null)}
        >
          <div className="relative flex w-[calc(100vw-3rem)] flex-col gap-3 max-h-[90vh]">
            <div className="relative flex min-h-[50vh] w-full items-center justify-center">
              {canNavigatePrevious && (
                <button
                  onClick={(event) => {
                    event.stopPropagation();
                    navigateLightbox(-1);
                  }}
                  aria-label={intl.formatMessage({ id: "common.previous" })}
                  className="absolute left-0 top-1/2 z-20 -translate-y-1/2
                             grid h-4/5 w-16 place-items-center
                             text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]
                             transition-colors"
                >
                  <ChevronLeft className="h-10 w-10" strokeWidth={1.8} aria-hidden="true" />
                </button>
              )}
              {canNavigateNext && (
                <button
                  onClick={(event) => {
                    event.stopPropagation();
                    navigateLightbox(1);
                  }}
                  aria-label={intl.formatMessage({ id: "common.next" })}
                  className="absolute right-0 top-1/2 z-20 -translate-y-1/2
                             grid h-4/5 w-16 place-items-center
                             text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]
                             transition-colors"
                >
                  <ChevronRight className="h-10 w-10" strokeWidth={1.8} aria-hidden="true" />
                </button>
              )}

              {lightboxMediaLoading && (
                <div
                  onClick={(event) => event.stopPropagation()}
                  className="absolute inset-0 z-10 grid place-items-center rounded-md bg-black/35"
                >
                  <div className="h-8 w-8 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                </div>
              )}

              {isVideo(currentLightbox) ? (
                <video
                  key={currentLightbox.url}
                  src={mediaUrl(currentLightbox.url)}
                  controls
                  autoPlay
                  onCanPlay={() => setLightboxMediaLoading(false)}
                  onLoadedData={() => setLightboxMediaLoading(false)}
                  onError={() => setLightboxMediaLoading(true)}
                  onClick={(event) => event.stopPropagation()}
                  className={`rounded-md max-h-[75vh] ${lightboxMediaLoading ? "invisible" : "visible"}`}
                />
              ) : (
                <img
                  key={lightboxImageUrl}
                  src={mediaUrl(lightboxImageUrl ?? currentLightbox.url)}
                  alt={currentLightbox.filename}
                  onLoad={() => setLightboxMediaLoading(false)}
                  onError={() => {
                    // No preview could be made (e.g. unsupported format): show the original.
                    if (lightboxImageUrl !== currentLightbox.url) {
                      setFailedPreviews((current) => new Set(current).add(currentLightbox.url));
                    } else {
                      setLightboxMediaLoading(false);
                    }
                  }}
                  onClick={(event) => event.stopPropagation()}
                  className={`rounded-md max-h-[75vh] ${lightboxMediaLoading ? "invisible" : "visible"}`}
                />
              )}
            </div>

            <div
              onClick={(event) => event.stopPropagation()}
              className="flex flex-col items-start gap-2 w-full text-xs font-mono text-(--color-text-dim)"
            >
              <span className="break-all">{currentLightbox.filename}</span>
              <span>{formatBytes(currentLightbox.size)} - {formatDate(currentLightbox.createdAt, intl.locale)}</span>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={mediaUrl(currentLightbox.url)}
                  download={currentLightbox.filename}
                  onClick={(e) => e.stopPropagation()}
                  className="px-3 py-1.5 rounded border border-(--color-border-hi)
                             text-(--color-text-dim)
                             hover:text-(--color-text)
                             transition-colors no-underline"
                >
                  {intl.formatMessage({ id: "common.download" })}
                </a>

                {currentLightbox.canDelete && (
                  <button
                    onClick={() => handleDelete(currentLightbox)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-red-900
                               text-(--color-danger)
                               hover:bg-red-950/40
                               transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {intl.formatMessage({ id: "library.delete" })}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
