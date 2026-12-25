#!/bin/sh
# Starts PostgreSQL and the app in one small container. The data is thrown away with the container,
# so durability is off, and the database only listens inside it.
set -e
postgres -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp \
  -c shared_buffers=16MB -c max_connections=15 -c jit=off \
  -c wal_level=minimal -c max_wal_senders=0 -c max_wal_size=64MB \
  -c fsync=off -c synchronous_commit=off -c full_page_writes=off &
until pg_isready -q -h 127.0.0.1; do sleep 0.2; done

export DATABASE_URL=postgres://node@127.0.0.1:5432/postgres
export DEMO=1 DEMO_RESET=1 TRUST_PROXY=1
exec node --max-old-space-size=96 server/main.ts
