#!/usr/bin/env bash
# ==============================================================================
# backup-restic.sh — Backup giornaliero cifrato con restic (NF-40)
# Salva PostgreSQL (ancora, umami, glitchtip) + Garage (meta e data):
#   - 14 giorni di conservazione nel repository locale (RESTIC_REPOSITORY_LOCAL)
#   - 30 giorni di conservazione sullo storage esterno in UE (RESTIC_REPOSITORY_REMOTE)
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${INFRA_DIR}/docker-compose.yml}"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env}"

CLI_RESTIC_PASSWORD="${RESTIC_PASSWORD:-}"
CLI_LOCAL_REPO="${RESTIC_REPOSITORY_LOCAL:-}"
CLI_REMOTE_REPO="${RESTIC_REPOSITORY_REMOTE:-}"
CLI_DB_USER="${DB_USER:-}"
CLI_DB_NAME="${DB_NAME:-}"
CLI_DB_PASSWORD="${DB_PASSWORD:-}"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

[[ -n "${CLI_RESTIC_PASSWORD}" ]] && RESTIC_PASSWORD="${CLI_RESTIC_PASSWORD}"
[[ -n "${CLI_LOCAL_REPO}" ]] && RESTIC_REPOSITORY_LOCAL="${CLI_LOCAL_REPO}"
[[ -n "${CLI_REMOTE_REPO}" ]] && RESTIC_REPOSITORY_REMOTE="${CLI_REMOTE_REPO}"
[[ -n "${CLI_DB_USER}" ]] && DB_USER="${CLI_DB_USER}"
[[ -n "${CLI_DB_NAME}" ]] && DB_NAME="${CLI_DB_NAME}"
[[ -n "${CLI_DB_PASSWORD}" ]] && DB_PASSWORD="${CLI_DB_PASSWORD}"

if ! command -v restic >/dev/null 2>&1; then
  echo "[ERRORE] Il comando 'restic' non è installato sulla macchina." >&2
  exit 1
fi

if [[ -z "${RESTIC_PASSWORD:-}" || "${RESTIC_PASSWORD}" == CHANGE_ME_* ]]; then
  echo "[ERRORE] Imposta una RESTIC_PASSWORD valida in ${ENV_FILE}." >&2
  exit 1
fi
export RESTIC_PASSWORD

LOCAL_REPO="${RESTIC_REPOSITORY_LOCAL:-/var/backups/ancora-restic}"
REMOTE_REPO="${RESTIC_REPOSITORY_REMOTE:-}"
DB_USER_NAME="${DB_USER:-ancora}"
MAIN_DB_NAME="${DB_NAME:-ancora}"

STAGE_DIR="$(mktemp -d -t ancora-backup-XXXXXX)"
chmod 700 "${STAGE_DIR}"
cleanup() {
  rm -rf "${STAGE_DIR}"
}
trap cleanup EXIT

mkdir -p "${STAGE_DIR}/postgres" "${STAGE_DIR}/garage/meta" "${STAGE_DIR}/garage/data"

pg_exec() {
  if [[ -n "${POSTGRES_CONTAINER:-}" ]]; then
    docker exec -i -e "PGPASSWORD=${DB_PASSWORD:-}" "${POSTGRES_CONTAINER}" "$@"
  else
    docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" exec -T -e "PGPASSWORD=${DB_PASSWORD:-}" postgres "$@"
  fi
}

echo "[1/4] Esportazione logica PostgreSQL (${MAIN_DB_NAME}, umami, glitchtip)..."
pg_exec pg_dump -h 127.0.0.1 -U "${DB_USER_NAME}" -d "${MAIN_DB_NAME}" -Fc --no-owner --no-privileges \
  > "${STAGE_DIR}/postgres/ancora.dump"

if [[ ! -s "${STAGE_DIR}/postgres/ancora.dump" ]]; then
  echo "[ERRORE] Il dump PostgreSQL ancora.dump è vuoto." >&2
  exit 1
fi

for EXTRA_DB in umami glitchtip; do
  if pg_exec psql -h 127.0.0.1 -U "${DB_USER_NAME}" -d postgres -tAc \
    "SELECT 1 FROM pg_database WHERE datname='${EXTRA_DB}'" | grep -qx "1"; then
    pg_exec pg_dump -h 127.0.0.1 -U "${DB_USER_NAME}" -d "${EXTRA_DB}" -Fc --no-owner --no-privileges \
      > "${STAGE_DIR}/postgres/${EXTRA_DB}.dump"
  fi
done

echo "[2/4] Copia metadati e blocchi oggetti di Garage S3..."
if [[ -n "${GARAGE_DATA_SOURCE_DIR:-}" ]]; then
  if [[ -d "${GARAGE_DATA_SOURCE_DIR}/meta" ]]; then
    cp -a "${GARAGE_DATA_SOURCE_DIR}/meta/." "${STAGE_DIR}/garage/meta/"
  fi
  if [[ -d "${GARAGE_DATA_SOURCE_DIR}/data" ]]; then
    cp -a "${GARAGE_DATA_SOURCE_DIR}/data/." "${STAGE_DIR}/garage/data/"
  fi
elif [[ -n "${GARAGE_CONTAINER:-}" ]]; then
  docker cp "${GARAGE_CONTAINER}:/var/lib/garage/meta/." "${STAGE_DIR}/garage/meta/"
  docker cp "${GARAGE_CONTAINER}:/var/lib/garage/data/." "${STAGE_DIR}/garage/data/"
else
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" cp \
    garage:/var/lib/garage/meta/. "${STAGE_DIR}/garage/meta/"
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" cp \
    garage:/var/lib/garage/data/. "${STAGE_DIR}/garage/data/"
fi

DUMP_SHA256="$(sha256sum "${STAGE_DIR}/postgres/ancora.dump" | awk '{print $1}')"
CREATED_AT_UTC="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

cat > "${STAGE_DIR}/backup-manifest.json" <<EOF
{
  "createdAtUtc": "${CREATED_AT_UTC}",
  "appVersion": "${APP_VERSION:-unknown}",
  "mainDatabase": "${MAIN_DB_NAME}",
  "ancoraDumpSha256": "${DUMP_SHA256}"
}
EOF

run_restic_target() {
  local repo="$1"
  local keep_days="$2"
  local label="$3"

  if [[ "${repo}" == /* ]]; then
    mkdir -p "${repo}"
    chmod 700 "${repo}"
  fi

  if ! restic -r "${repo}" cat config >/dev/null 2>&1; then
    echo "[INFO] Inizializzazione nuovo repository restic (${label}): ${repo}"
    restic -r "${repo}" init
  fi

  echo "[INFO] Invio snapshot cifrato su ${label} (conservazione ${keep_days} giorni)..."
  restic -r "${repo}" backup "${STAGE_DIR}" --tag "ancora-daily" --host "ancora-vps"
  restic -r "${repo}" forget --tag "ancora-daily" --keep-daily "${keep_days}" --prune
  restic -r "${repo}" check
}

echo "[3/4] Salvataggio cifrato nel repository locale (14 giorni)..."
run_restic_target "${LOCAL_REPO}" 14 "locale"

if [[ -n "${REMOTE_REPO}" ]]; then
  echo "[4/4] Replica cifrata sullo storage esterno in UE (30 giorni)..."
  run_restic_target "${REMOTE_REPO}" 30 "esterno-ue"
else
  echo "[4/4] ATTENZIONE: RESTIC_REPOSITORY_REMOTE non configurato (solo copia locale eseguita)."
fi

echo "[OK] Backup cifrato completato (${CREATED_AT_UTC}, SHA-256 dump: ${DUMP_SHA256})."
