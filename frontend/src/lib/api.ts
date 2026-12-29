import { intl } from "../i18n/messages";

const BASE_URL = import.meta.env.VITE_API_URL ?? "";

export interface MediaFile {
  filename: string;
  size: number;
  createdAt: string;
  url: string;
  /** Small grid image. Created by the server on first request. */
  thumbnailUrl: string;
  /** Reduced image for the lightbox, or null when the original is shown directly. */
  previewUrl: string | null;
  canDelete: boolean;
  type: "images" | "videos";
}

export type MediaTypeFilter = "all" | "images" | "videos";
export type MediaSortMode = "timestamp" | "name" | "size";
export type MediaSortDirection = "asc" | "desc";

export interface MediaCounts {
  all: number;
  images: number;
  videos: number;
}

export interface UploadedFile {
  originalName: string;
  savedAs: string;
  type: "images" | "videos";
  size: number;
  path: string;
}

export type SessionRole = "user" | "admin";

async function readError(res: Response, fallback: string): Promise<Error> {
  try {
    const data = await res.json() as { error?: string };
    return new Error(data.error ?? fallback);
  } catch {
    return new Error(fallback);
  }
}

export async function login(password: string): Promise<SessionRole> {
  const res = await fetch(`${BASE_URL}/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: {
      "X-Upload-Password": password,
    },
  });

  if (!res.ok) {
    throw await readError(
      res,
      intl.formatMessage({ id: "errors.loginFailedWithStatus" }, { status: res.status })
    );
  }

  const data = await res.json() as { role: SessionRole };
  return data.role;
}

export async function fetchSessionRole(): Promise<SessionRole | null> {
  const res = await fetch(`${BASE_URL}/auth/session`, {
    credentials: "include",
  });

  if (res.status === 401) return null;

  if (!res.ok) {
    throw await readError(
      res,
      intl.formatMessage({ id: "errors.fetchSessionFailed" })
    );
  }

  const data = await res.json() as { role: SessionRole };
  return data.role;
}

export async function logout(): Promise<void> {
  await fetch(`${BASE_URL}/auth/logout`, {
    method: "POST",
    credentials: "include",
  });
}

export async function uploadFiles(
  files: File[],
  onProgress?: (pct: number) => void
): Promise<UploadedFile[]> {
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  let completedBytes = 0;
  const uploaded: UploadedFile[] = [];

  for (const file of files) {
    const result = await uploadFile(file, (loaded) => {
      if (!onProgress || totalBytes === 0) return;
      onProgress(Math.round(((completedBytes + loaded) / totalBytes) * 100));
    });

    uploaded.push(...result);
    completedBytes += file.size;
    onProgress?.(Math.round((completedBytes / totalBytes) * 100));
  }

  return uploaded;
}

function uploadFile(
  file: File,
  onProgress?: (loaded: number) => void
): Promise<UploadedFile[]> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("files", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE_URL}/upload`);
    xhr.withCredentials = true;
    xhr.timeout = 0;

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(e.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 201) {
        resolve((JSON.parse(xhr.responseText) as { uploaded: UploadedFile[] }).uploaded);
      } else {
        try {
          const err = JSON.parse(xhr.responseText) as { error?: string };
          reject(new Error(
            err.error ?? intl.formatMessage({ id: "errors.uploadFailedWithStatus" }, { status: xhr.status })
          ));
        } catch {
          reject(new Error(intl.formatMessage({ id: "errors.uploadFailedWithStatus" }, { status: xhr.status })));
        }
      }
    };

    xhr.onerror = () => reject(new Error(intl.formatMessage({ id: "errors.networkUpload" })));
    xhr.ontimeout = () => reject(new Error(intl.formatMessage({ id: "errors.networkUpload" })));
    xhr.onabort = () => reject(new Error(intl.formatMessage({ id: "errors.networkUpload" })));
    xhr.send(form);
  });
}

/** The whole library, newest first. Unchanged lists are answered from the browser cache. */
export async function fetchMedia(): Promise<MediaFile[]> {
  const res = await fetch(`${BASE_URL}/media/all`, { credentials: "include" });
  if (!res.ok) {
    throw await readError(
      res,
      intl.formatMessage({ id: "errors.fetchMediaFailed" })
    );
  }
  return (await res.json() as { items: MediaFile[] }).items;
}

export async function deleteMedia(path: string): Promise<void> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "DELETE",
    credentials: "include",
  });

  if (!res.ok) {
    throw await readError(
      res,
      intl.formatMessage({ id: "errors.deleteFailedWithStatus" }, { status: res.status })
    );
  }
}

export function downloadAllUrl(): string {
  return `${BASE_URL}/media/download-all`;
}

// Posts a hidden form so the browser streams the ZIP straight to disk instead of
// buffering it in memory, which fails for large selections on phones.
export function downloadSelectedMedia(paths: string[]): void {
  const frameName = "media-share-download";
  let frame = document.querySelector<HTMLIFrameElement>(`iframe[name="${frameName}"]`);
  if (!frame) {
    frame = document.createElement("iframe");
    frame.name = frameName;
    frame.hidden = true;
    document.body.appendChild(frame);
  }

  const form = document.createElement("form");
  form.method = "POST";
  form.action = `${BASE_URL}/media/download-selected`;
  form.target = frameName;
  form.hidden = true;

  const input = document.createElement("input");
  input.type = "hidden";
  input.name = "paths";
  input.value = JSON.stringify(paths);
  form.appendChild(input);

  document.body.appendChild(form);
  form.submit();
  form.remove();
}

export function mediaUrl(path: string): string {
  return `${BASE_URL}${path}`;
}
