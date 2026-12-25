#!/bin/sh
# Push the logos into the Worker. Needs the admin token the Worker knows as ADMIN_TOKEN.
#
#   RUNWAY_ADMIN_TOKEN=... ./logos.sh <code> [logos.json]
#
# The file it sends is never committed: logos.json is in .gitignore (see worker/src/logos.js).
set -e
CODE="$1"
FILE="${2:-logos.json}"
[ -n "$CODE" ] || { echo "usage: RUNWAY_ADMIN_TOKEN=... ./logos.sh <code> [file]"; exit 1; }
[ -n "$RUNWAY_ADMIN_TOKEN" ] || { echo "set RUNWAY_ADMIN_TOKEN"; exit 1; }
[ -f "$FILE" ] || { echo "no such file: $FILE"; exit 1; }
API="${RUNWAY_API:-https://runway.paul-o-a04.workers.dev}"
curl -sS -X PUT "$API/api/logos/$CODE" \
  -H "Authorization: Bearer $RUNWAY_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary "@$FILE"
echo
