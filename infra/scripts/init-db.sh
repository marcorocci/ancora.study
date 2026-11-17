#!/usr/bin/env bash
# ==============================================================================
# init-db.sh — Verifica/crea in modo idempotente i database umami e glitchtip
# e l'estensione pgvector in PostgreSQL 17.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${INFRA_DIR}/docker-compose.yml}"

if [[ -f "${INFRA_DIR}/.env" ]]; then
  # shellcheck disable=SC1091
  source "${INFRA_DIR}/.env"
fi

DB_USER="${DB_USER:-ancora}"
DB_NAME="${DB_NAME:-ancora}"

echo "[INFO] Verifica database secondari e estensioni in Postgres..."

for TARGET_DB in umami glitchtip; do
  EXISTS="$(docker compose -f "${COMPOSE_FILE}" exec -T postgres \
    psql -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT 1 FROM pg_database WHERE datname='${TARGET_DB}'")"
  if [[ "${EXISTS}" != "1" ]]; then
    docker compose -f "${COMPOSE_FILE}" exec -T postgres \
      psql -U "${DB_USER}" -d "${DB_NAME}" -c "CREATE DATABASE ${TARGET_DB} OWNER ${DB_USER};"
    echo "  -> Creato database ${TARGET_DB}"
  else
    echo "  -> Database ${TARGET_DB} già presente"
  fi
done

docker compose -f "${COMPOSE_FILE}" exec -T postgres \
  psql -U "${DB_USER}" -d "${DB_NAME}" -c 'CREATE EXTENSION IF NOT EXISTS "pgcrypto"; CREATE EXTENSION IF NOT EXISTS "vector";'

echo "[OK] Postgres 17 + pgvector pronto."
