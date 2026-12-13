#!/bin/sh
set -eu

CONF_FILE="/etc/nginx/conf.d/default.conf"
MINIO_URL="${MINIO_PUBLIC_URL:-http://localhost:9000}"

# Extract scheme://host[:port] origin without path or trailing slash
MINIO_ORIGIN=$(printf '%s' "$MINIO_URL" | sed -E 's#^(https?://[^/]+).*#\1#')

if [ -n "$MINIO_ORIGIN" ] && [ -f "$CONF_FILE" ]; then
  ESCAPED_ORIGIN=$(printf '%s' "$MINIO_ORIGIN" | sed 's/[&|]/\\&/g')
  sed -i "s|http://localhost:9000|${ESCAPED_ORIGIN}|g" "$CONF_FILE"
fi
