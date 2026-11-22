#!/usr/bin/env bash
# ==============================================================================
# check-health.sh — Verifica che tutti i servizi locali e il reverse proxy
# rispondano correttamente (NF-01, NF-41, NF-42).
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env}"

CLI_API_PORT="${API_PORT:-}"
CLI_FRONTEND_PORT="${FRONTEND_PORT:-}"
CLI_LANDING_PORT="${LANDING_PORT:-}"
CLI_PUBLIC_DOMAIN="${PUBLIC_DOMAIN:-}"

if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
fi

API_PORT="${CLI_API_PORT:-${API_PORT:-8080}}"
FRONTEND_PORT="${CLI_FRONTEND_PORT:-${FRONTEND_PORT:-3000}}"
LANDING_PORT="${CLI_LANDING_PORT:-${LANDING_PORT:-3002}}"
PUBLIC_DOMAIN="${CLI_PUBLIC_DOMAIN:-${PUBLIC_DOMAIN:-}}"

echo "[1/4] Controllo health backend locale (127.0.0.1:${API_PORT})..."
HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${API_PORT}/actuator/health")"
echo "  -> ${HEALTH_JSON}"
echo "${HEALTH_JSON}" | grep -q '"status":"UP"'

echo "[2/4] Controllo frontend app locale (127.0.0.1:${FRONTEND_PORT})..."
curl -fsSI "http://127.0.0.1:${FRONTEND_PORT}/" | head -n 1

echo "[3/4] Controllo landing page locale (127.0.0.1:${LANDING_PORT})..."
curl -fsSI "http://127.0.0.1:${LANDING_PORT}/" | head -n 1

if [[ -n "${PUBLIC_DOMAIN}" ]]; then
  echo "[4/4] Controllo HTTPS + HSTS su https://${PUBLIC_DOMAIN} (NF-01)..."
  HEADERS="$(curl -fsSI "https://${PUBLIC_DOMAIN}/actuator/health")"
  echo "${HEADERS}" | grep -qi "strict-transport-security:"
  echo "  -> Header Strict-Transport-Security presente."
else
  echo "[4/4] Dominio pubblico non specificato (imposta PUBLIC_DOMAIN=app.ancora.study sulla VPS)."
fi

echo "[OK] Tutte le verifiche superate."
