// File types the server knows how to store, preview and serve. Files are recognised
// by extension only: the MIME type is sent by the client and cannot be trusted.
// ALLOWED_EXTENSIONS can narrow this list but not extend it.
export const SUPPORTED_IMAGE_EXTENSIONS = [
  ".avif", ".gif", ".heic", ".heif", ".jpeg", ".jpg", ".png", ".webp",
];

export const SUPPORTED_VIDEO_EXTENSIONS = [
  ".3g2", ".3gp", ".avi", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg",
  ".mts", ".ogg", ".ogv", ".ts", ".webm",
];
