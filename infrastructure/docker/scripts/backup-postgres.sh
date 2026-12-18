#!/usr/bin/env sh
set -eu
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR=${BACKUP_DIR:-/backups}
mkdir -p "$BACKUP_DIR"
pg_dump "$DATABASE_URL" | gzip > "$BACKUP_DIR/louiai_ibaas_${TIMESTAMP}.sql.gz"
echo "Backup created: $BACKUP_DIR/louiai_ibaas_${TIMESTAMP}.sql.gz"
