#!/usr/bin/env bash
# ==============================================================================
# generate-env.sh — Genera in modo idempotente infra/.env e infra/garage/garage.toml
# Non sovrascrive segreti già presenti se viene rieseguito.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${INFRA_DIR}/.env"
EXAMPLE_FILE="${INFRA_DIR}/.env.example"
GARAGE_TEMPLATE="${INFRA_DIR}/garage/garage.toml.template"
GARAGE_CONFIG="${INFRA_DIR}/garage/garage.toml"

if [[ ! -f "${ENV_FILE}" ]]; then
  cp "${EXAMPLE_FILE}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  echo "[OK] Creato ${ENV_FILE} da .env.example (permessi 600)."
else
  chmod 600 "${ENV_FILE}"
  echo "[OK] ${ENV_FILE} esiste già: aggiorno solo eventuali segreti segnaposto."
fi

replace_if_placeholder() {
  local key="$1"
  local placeholder="$2"
  local generated="$3"
  if grep -q "^${key}=${placeholder}$" "${ENV_FILE}"; then
    sed -i "s|^${key}=${placeholder}$|${key}=${generated}|" "${ENV_FILE}"
    echo "  -> Generato segreto per ${key}"
  fi
}

replace_if_placeholder "DB_PASSWORD" "CHANGE_ME_WITH_OPENSSL_RAND_HEX_24" "$(openssl rand -hex 24)"
replace_if_placeholder "MASTER_ENCRYPTION_KEY" "CHANGE_ME_WITH_OPENSSL_RAND_BASE64_32" "$(openssl rand -base64 32)"
replace_if_placeholder "GARAGE_RPC_SECRET" "CHANGE_ME_WITH_OPENSSL_RAND_HEX_32" "$(openssl rand -hex 32)"
replace_if_placeholder "GARAGE_ADMIN_TOKEN" "CHANGE_ME_WITH_OPENSSL_RAND_HEX_32" "$(openssl rand -hex 32)"
replace_if_placeholder "GLITCHTIP_SECRET_KEY" "CHANGE_ME_WITH_OPENSSL_RAND_HEX_32" "$(openssl rand -hex 32)"
replace_if_placeholder "UMAMI_APP_SECRET" "CHANGE_ME_WITH_OPENSSL_RAND_HEX_32" "$(openssl rand -hex 32)"
replace_if_placeholder "RESTIC_PASSWORD" "CHANGE_ME_WITH_OPENSSL_RAND_HEX_32" "$(openssl rand -hex 32)"

GARAGE_RPC="$(grep '^GARAGE_RPC_SECRET=' "${ENV_FILE}" | cut -d= -f2-)"
GARAGE_ADMIN="$(grep '^GARAGE_ADMIN_TOKEN=' "${ENV_FILE}" | cut -d= -f2-)"

sed \
  -e "s|__GARAGE_RPC_SECRET__|${GARAGE_RPC}|g" \
  -e "s|__GARAGE_ADMIN_TOKEN__|${GARAGE_ADMIN}|g" \
  "${GARAGE_TEMPLATE}" > "${GARAGE_CONFIG}"
chmod 600 "${GARAGE_CONFIG}"
echo "[OK] Configurazione ${GARAGE_CONFIG} sincronizzata."
