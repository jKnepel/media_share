#!/bin/sh
set -e

# The server runs as the unprivileged "node" user. Volumes created by older
# versions (or bind mounts) may be owned by root, so fix that before dropping root.
UPLOAD_DIR="${UPLOAD_DIR:-/app/uploads}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$UPLOAD_DIR"
  if [ "$(stat -c %u "$UPLOAD_DIR")" != "$(id -u node)" ]; then
    chown -R node:node "$UPLOAD_DIR"
  fi
  exec su-exec node "$@"
fi

exec "$@"
