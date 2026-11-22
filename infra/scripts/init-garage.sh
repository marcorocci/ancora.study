#!/usr/bin/env bash
# ==============================================================================
# init-garage.sh — Inizializza in modo idempotente layout, chiave e bucket S3
# in Garage e salva le credenziali in infra/.env se non ancora impostate.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${INFRA_DIR}/docker-compose.yml}"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env}"

COMPOSE_ARGS=(-f "${COMPOSE_FILE}")
if [[ -f "${ENV_FILE}" ]]; then
  COMPOSE_ARGS=(--env-file "${ENV_FILE}" -f "${COMPOSE_FILE}")
fi

BUCKET_NAME="${S3_BUCKET:-ancora-files}"
KEY_NAME="${GARAGE_KEY_NAME:-ancora-app-key}"
CAPACITY="${GARAGE_CAPACITY:-500G}"

garage_cli() {
  docker compose "${COMPOSE_ARGS[@]}" exec -T garage /garage "$@"
}

NODE_ID="$(garage_cli status | awk '/^[0-9a-f]{16}/ {print $1; exit}')"
if [[ -z "${NODE_ID}" ]]; then
  echo "[ERRORE] Impossibile leggere il Node ID di Garage." >&2
  exit 1
fi
echo "[INFO] Garage Node ID: ${NODE_ID}"

if garage_cli layout show | grep -q "No nodes currently have a role"; then
  garage_cli layout assign -z eu1 -c "${CAPACITY}" "${NODE_ID}"
  NEXT_VER="$(garage_cli layout show | awk '/staged role changes/ {found=1} END {print 1}')"
  garage_cli layout apply --version "${NEXT_VER}" || garage_cli layout apply --version 1
  echo "[OK] Layout Garage applicato (${CAPACITY})."
else
  echo "[OK] Layout Garage già configurato."
fi

if ! garage_cli bucket list | awk '{print $NF}' | grep -qx "${BUCKET_NAME}"; then
  garage_cli bucket create "${BUCKET_NAME}"
  echo "[OK] Creato bucket ${BUCKET_NAME}."
else
  echo "[OK] Bucket ${BUCKET_NAME} già esistente."
fi

if ! garage_cli key list | grep -q "${KEY_NAME}"; then
  KEY_OUTPUT="$(garage_cli key create "${KEY_NAME}")"
  ACCESS_KEY="$(echo "${KEY_OUTPUT}" | awk '/Key ID:/ {print $3}')"
  SECRET_KEY="$(echo "${KEY_OUTPUT}" | awk '/Secret key:/ {print $3}')"
  if [[ -f "${ENV_FILE}" && -n "${ACCESS_KEY}" && -n "${SECRET_KEY}" ]]; then
    sed -i "s|^S3_ACCESS_KEY=.*$|S3_ACCESS_KEY=${ACCESS_KEY}|" "${ENV_FILE}"
    sed -i "s|^S3_SECRET_KEY=.*$|S3_SECRET_KEY=${SECRET_KEY}|" "${ENV_FILE}"
    echo "[OK] Credenziali S3 salvate in ${ENV_FILE} (Key ID: ${ACCESS_KEY})."
  fi
else
  echo "[OK] Chiave Garage ${KEY_NAME} già esistente."
fi

garage_cli bucket allow --read --write --owner "${BUCKET_NAME}" --key "${KEY_NAME}"
echo "[OK] Permessi bucket ${BUCKET_NAME} confermati per ${KEY_NAME}."
