#!/usr/bin/env bash
# Starts a built Docker image on an empty data folder and uses it the way a
# deployment does: sign in, save an Entry, make a thumbnail, Import, stop.
# Usage: scripts/smoke-test-image.sh <image>
set -euo pipefail

image="$1"
name="paralog-smoke-$$"
work="$(mktemp -d)"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
fail() { echo "FAILED: $1" >&2; docker logs "$name" >&2 || true; exit 1; }

docker run -d --name "$name" -p 127.0.0.1::3000 -e PARALOG_PASSWORD=smoke -e PARALOG_AUTH_SECRET=smoke-test-secret "$image" >/dev/null
base="http://$(docker port "$name" 3000/tcp | head -1)"
for _ in $(seq 60); do curl -fsS -o /dev/null "$base/" 2>/dev/null && break; sleep 0.5; done

[ "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/calendar?month=2026-01")" = 401 ] || fail "the API answers without signing in"
curl -fsS -o /dev/null -c "$work/cookies" -H 'Content-Type: application/json' -d '{"password":"smoke"}' "$base/api/auth/login" || fail "signing in"
signed_in() { curl -fsS -b "$work/cookies" "$@"; }
signed_in -o /dev/null -X PUT -H 'Content-Type: application/json' -d '{"content":"Hello from the image."}' "$base/api/entries?date=2026-01-02" || fail "saving an Entry"
docker exec "$name" cat "/data/2026/01-January/2026-01-02-Friday.md" | grep -q "Hello from the image." || fail "the Entry is not a Markdown file"

upload="$(signed_in -F "file=@$(dirname "$0")/../public/icon-512.png;type=image/png" "$base/api/uploads")" || fail "uploading"
attachment="$(sed -E 's/.*"path":"([^"]+)".*/\1/' <<< "$upload")"
signed_in -o "$work/thumbnail" --get --data-urlencode "path=$attachment" "$base/api/attachments/thumbnail" || fail "making a thumbnail"
[ -s "$work/thumbnail" ] || fail "the thumbnail is empty"

docker exec "$name" sh -c 'mkdir /data/import && echo "Imported." > /data/import/2020-02-02.md'
# Read whole before searching: grep -q leaves at the first match, and an Import
# still printing then dies of a closed pipe, which pipefail reports as a failure.
imported="$(docker exec "$name" node import.mjs /data/import)" || fail "Import: $imported"
grep -q "Imported 1 Entry" <<< "$imported" || fail "Import: $imported"

started="$(date +%s)"
docker stop "$name" >/dev/null
[ $(( $(date +%s) - started )) -lt 8 ] || fail "the server did not stop when asked"
[ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = 0 ] || fail "the server did not stop cleanly"
echo "The image works."
