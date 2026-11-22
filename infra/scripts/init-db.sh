#!/usr/bin/env bash
# ==============================================================================
# init-db.sh — Verifica/crea in modo idempotente i database umami e glitchtip
# e l'estensione pgvector in PostgreSQL 17.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${INFRA_DIR}/docker-compose.yml}"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env}"

COMPOSE_ARGS=(-f "${COMPOSE_FILE}")
if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  COMPOSE_ARGS=(--env-file "${ENV_FILE}" -f "${COMPOSE_FILE}")
fi

DB_USER="${DB_USER:-ancora}"
DB_NAME="${DB_NAME:-ancora}"

echo "[INFO] Verifica database secondari e estensioni in Postgres..."

for TARGET_DB in umami glitchtip; do
  EXISTS="$(docker compose "${COMPOSE_ARGS[@]}" exec -T postgres \
    psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT 1 FROM pg_database WHERE datname='${TARGET_DB}'")"
  if [[ "${EXISTS}" != "1" ]]; then
    docker compose "${COMPOSE_ARGS[@]}" exec -T postgres \
      psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -c "CREATE DATABASE ${TARGET_DB} OWNER ${DB_USER};"
    echo "  -> Creato database ${TARGET_DB}"
  else
    echo "  -> Database ${TARGET_DB} già presente"
  fi
done

docker compose "${COMPOSE_ARGS[@]}" exec -T postgres \
  psql -h 127.0.0.1 -U "${DB_USER}" -d "${DB_NAME}" -c 'CREATE EXTENSION IF NOT EXISTS "pgcrypto"; CREATE EXTENSION IF NOT EXISTS "vector";'

echo "[OK] Postgres 17 + pgvector pronto."
