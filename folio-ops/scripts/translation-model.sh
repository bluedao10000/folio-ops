#!/bin/bash
set -euo pipefail
cd /opt/folio-ops/newsroom
exec docker exec -i folio-ops-app-1 node --input-type=module -e "$(cat translation-model.mjs)"
