#!/usr/bin/env bash
# ==============================================================================
# check-health.sh — Verifica che tutti i servizi locali e il reverse proxy
# rispondano correttamente (NF-01, NF-41, NF-42).
# ==============================================================================
set -euo pipefail

API_PORT="${API_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"
PUBLIC_DOMAIN="${PUBLIC_DOMAIN:-}"

echo "[1/3] Controllo health backend locale (127.0.0.1:${API_PORT})..."
HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${API_PORT}/actuator/health")"
echo "  -> ${HEALTH_JSON}"
echo "${HEALTH_JSON}" | grep -q '"status":"UP"'

echo "[2/3] Controllo frontend statico locale (127.0.0.1:${FRONTEND_PORT})..."
curl -fsSI "http://127.0.0.1:${FRONTEND_PORT}/" | head -n 1

if [[ -n "${PUBLIC_DOMAIN}" ]]; then
  echo "[3/3] Controllo HTTPS + HSTS su https://${PUBLIC_DOMAIN} (NF-01)..."
  HEADERS="$(curl -fsSI "https://${PUBLIC_DOMAIN}/actuator/health")"
  echo "${HEADERS}" | grep -qi "strict-transport-security:"
  echo "  -> Header Strict-Transport-Security presente."
else
  echo "[3/3] Dominio pubblico non specificato (imposta PUBLIC_DOMAIN=app.ancora.study sulla VPS)."
fi

echo "[OK] Tutte le verifiche superate."
