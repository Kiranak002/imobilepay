#!/bin/sh
set -e

mkdir -p /data

if [ ! -f /data/imobile.db ]; then
  cp /seed/imobile.db /data/imobile.db
  cp /seed/imobile.db-wal /data/imobile.db-wal
fi

exec "$@"

