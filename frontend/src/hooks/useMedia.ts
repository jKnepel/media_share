import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchMedia,
  MediaCounts,
  MediaFile,
  MediaSortDirection,
  MediaSortMode,
  MediaTypeFilter,
} from "../lib/api";
import { intl } from "../i18n/messages";

const PAGE_LIMIT = 60;
const defaultSortDirection: Record<MediaSortMode, MediaSortDirection> = {
  timestamp: "desc",
  name: "asc",
  size: "desc",
};

export function useMedia(enabled: boolean) {
  const [allItems, setAllItems] = useState<MediaFile[]>([]);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_LIMIT);
  const [tab, setTab] = useState<MediaTypeFilter>("all");
  const [sortMode, setSortMode] = useState<MediaSortMode>("timestamp");
  const [sortDirection, setSortDirection] = useState<MediaSortDirection>("desc");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const counts = useMemo<MediaCounts>(() => ({
    all: allItems.length,
    images: allItems.filter((item) => item.type === "images").length,
    videos: allItems.filter((item) => item.type === "videos").length,
  }), [allItems]);

  const filteredItems = useMemo(() => {
    const selected = tab === "all"
      ? allItems
      : allItems.filter((item) => item.type === tab);

    return [...selected].sort((a, b) => {
      let result: number;

      if (sortMode === "name") {
        result = a.filename.localeCompare(b.filename, undefined, {
          numeric: true,
          sensitivity: "base",
        });
      } else if (sortMode === "size") {
        result = a.size - b.size;
      } else {
        result = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }

      return sortDirection === "asc" ? result : -result;
    });
  }, [allItems, sortDirection, sortMode, tab]);

  const items = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit]
  );
  const total = filteredItems.length;
  const hasMore = visibleLimit < total;

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    try {
      const nextItems = await fetchMedia();
      setAllItems(nextItems);
      setVisibleLimit(PAGE_LIMIT);
    } catch (e) {
      setError(e instanceof Error ? e.message : intl.formatMessage({ id: "errors.fetchMediaFailed" }));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  const loadMore = useCallback(async () => {
    if (!enabled || loading || !hasMore) return;
    setVisibleLimit((current) => current + PAGE_LIMIT);
  }, [enabled, hasMore, loading]);

  function handleTabChange(nextTab: MediaTypeFilter) {
    setTab(nextTab);
    setVisibleLimit(PAGE_LIMIT);
  }

  function handleSortClick(mode: MediaSortMode) {
    setVisibleLimit(PAGE_LIMIT);

    if (mode === sortMode) {
      setSortDirection((current) => current === "asc" ? "desc" : "asc");
      return;
    }

    setSortMode(mode);
    setSortDirection(defaultSortDirection[mode]);
  }

  useEffect(() => {
    if (!enabled) {
      setAllItems([]);
      setVisibleLimit(PAGE_LIMIT);
      return;
    }

    refresh();
  }, [enabled, refresh]);

  return {
    items,
    filteredItems,
    counts,
    total,
    hasMore,
    tab,
    sortMode,
    sortDirection,
    loading,
    loadingMore: false,
    error,
    refresh,
    loadMore,
    setTab: handleTabChange,
    handleSortClick,
  };
}
