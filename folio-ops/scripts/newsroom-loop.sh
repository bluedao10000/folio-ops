#!/usr/bin/env bash
set -euo pipefail
cd /opt/folio-ops/newsroom
: "${FOLIO_SITE_DOMAIN:?}"
exec 9>/run/folio-newsroom.lock
flock -n 9 || exit 0
docker exec -i -e FOLIO_SITE_DOMAIN folio-ops-app-1 node --input-type=module <worker.mjs
