#!/usr/bin/env bash
# ==============================================================================
# restore-verify-restic.sh — Ripristino notturno di prova e verifica (NF-40)
# Estrae l'ultimo snapshot restic, avvia un container temporaneo PostgreSQL 17
# isolato, ripristina il dump con pg_restore, verifica integrità SHA-256,
# leggibilità delle tabelle e presenza dei dati Garage, poi rimuove tutto.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env}"

CLI_RESTIC_PASSWORD="${RESTIC_PASSWORD:-}"
CLI_LOCAL_REPO="${RESTIC_REPOSITORY_LOCAL:-}"
CLI_REMOTE_REPO="${RESTIC_REPOSITORY_REMOTE:-}"
CLI_VERIFY_REPO="${VERIFY_REPOSITORY:-}"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

[[ -n "${CLI_RESTIC_PASSWORD}" ]] && RESTIC_PASSWORD="${CLI_RESTIC_PASSWORD}"
[[ -n "${CLI_LOCAL_REPO}" ]] && RESTIC_REPOSITORY_LOCAL="${CLI_LOCAL_REPO}"
[[ -n "${CLI_REMOTE_REPO}" ]] && RESTIC_REPOSITORY_REMOTE="${CLI_REMOTE_REPO}"
[[ -n "${CLI_VERIFY_REPO}" ]] && VERIFY_REPOSITORY="${CLI_VERIFY_REPO}"

if ! command -v restic >/dev/null 2>&1; then
  echo "[ERRORE] Il comando 'restic' non è installato." >&2
  exit 1
fi

if [[ -z "${RESTIC_PASSWORD:-}" || "${RESTIC_PASSWORD}" == CHANGE_ME_* ]]; then
  echo "[ERRORE] Imposta RESTIC_PASSWORD in ${ENV_FILE}." >&2
  exit 1
fi
export RESTIC_PASSWORD

TARGET_REPO="${VERIFY_REPOSITORY:-${RESTIC_REPOSITORY_REMOTE:-${RESTIC_REPOSITORY_LOCAL:-/var/backups/ancora-restic}}}"
PG_IMAGE="${VERIFY_PG_IMAGE:-pgvector/pgvector:pg17}"
TEMP_PG_CONTAINER="ancora-restore-verify-$$"
RESTORE_DIR="$(mktemp -d -t ancora-restore-XXXXXX)"
chmod 700 "${RESTORE_DIR}"

cleanup() {
  docker rm -f "${TEMP_PG_CONTAINER}" >/dev/null 2>&1 || true
  rm -rf "${RESTORE_DIR}"
}
trap cleanup EXIT

echo "[1/4] Controllo integrità repository restic (${TARGET_REPO})..."
restic -r "${TARGET_REPO}" check

echo "[2/4] Estrazione ultimo snapshot cifrato in cartella temporanea..."
restic -r "${TARGET_REPO}" restore latest --target "${RESTORE_DIR}"

DUMP_PATH="$(find "${RESTORE_DIR}" -type f -name 'ancora.dump' -print -quit)"
MANIFEST_PATH="$(find "${RESTORE_DIR}" -type f -name 'backup-manifest.json' -print -quit)"
GARAGE_DIR="$(find "${RESTORE_DIR}" -type d -name 'garage' -print -quit)"

if [[ -z "${DUMP_PATH}" || ! -s "${DUMP_PATH}" ]]; then
  echo "[ERRORE] File ancora.dump mancante o vuoto nello snapshot ripristinato." >&2
  exit 1
fi

if [[ -z "${GARAGE_DIR}" || ! -d "${GARAGE_DIR}/meta" || ! -d "${GARAGE_DIR}/data" ]]; then
  echo "[ERRORE] Struttura Garage (meta/data) mancante nello snapshot ripristinato." >&2
  exit 1
fi

if [[ -n "${MANIFEST_PATH}" && -f "${MANIFEST_PATH}" ]]; then
  EXPECTED_SHA="$(grep -oE '"ancoraDumpSha256":[[:space:]]*"[0-9a-f]{64}"' "${MANIFEST_PATH}" | grep -oE '[0-9a-f]{64}' || true)"
  ACTUAL_SHA="$(sha256sum "${DUMP_PATH}" | awk '{print $1}')"
  if [[ -n "${EXPECTED_SHA}" && "${EXPECTED_SHA}" != "${ACTUAL_SHA}" ]]; then
    echo "[ERRORE] Checksum SHA-256 non corrispondente (${ACTUAL_SHA} != ${EXPECTED_SHA})." >&2
    exit 1
  fi
fi

echo "[3/4] Avvio database temporaneo isolato (${PG_IMAGE}) e pg_restore..."
docker run -d \
  --name "${TEMP_PG_CONTAINER}" \
  -e POSTGRES_DB=ancora_verify \
  -e POSTGRES_USER=verify \
  -e POSTGRES_PASSWORD=verify_tmp_pw \
  "${PG_IMAGE}" >/dev/null

READY=0
for _ in $(seq 1 40); do
  if docker exec -e PGPASSWORD=verify_tmp_pw "${TEMP_PG_CONTAINER}" \
    psql -h 127.0.0.1 -U verify -d ancora_verify -tAc "SELECT 1;" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [[ "${READY}" -ne 1 ]]; then
  echo "[ERRORE] Il container PostgreSQL temporaneo non è diventato pronto entro 40 s." >&2
  exit 1
fi

docker exec -i -e PGPASSWORD=verify_tmp_pw "${TEMP_PG_CONTAINER}" \
  pg_restore -h 127.0.0.1 -U verify -d ancora_verify --no-owner --no-privileges --exit-on-error < "${DUMP_PATH}"

echo "[4/4] Verifica leggibilità tabelle nel database temporaneo..."
PUBLIC_TABLES="$(docker exec -e PGPASSWORD=verify_tmp_pw "${TEMP_PG_CONTAINER}" psql -h 127.0.0.1 -U verify -d ancora_verify -tAc \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" | tr -d '[:space:]')"

if [[ -z "${PUBLIC_TABLES}" || "${PUBLIC_TABLES}" -lt 1 ]]; then
  echo "[ERRORE] Nessuna tabella pubblica trovata dopo pg_restore." >&2
  exit 1
fi

for CHECK_TABLE in system_info users documents; do
  if docker exec -e PGPASSWORD=verify_tmp_pw "${TEMP_PG_CONTAINER}" psql -h 127.0.0.1 -U verify -d ancora_verify -tAc \
    "SELECT to_regclass('public.${CHECK_TABLE}') IS NOT NULL;" | grep -qx "t"; then
    ROW_COUNT="$(docker exec -e PGPASSWORD=verify_tmp_pw "${TEMP_PG_CONTAINER}" psql -h 127.0.0.1 -U verify -d ancora_verify -tAc \
      "SELECT COUNT(*) FROM public.${CHECK_TABLE};" | tr -d '[:space:]')"
    echo "  -> Tabella ${CHECK_TABLE} leggibile (${ROW_COUNT} righe)"
  fi
done

echo "[OK] Verifica ripristino completata: ${PUBLIC_TABLES} tabelle ripristinate e leggibili."
