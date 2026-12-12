#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ ! -f docker/deploy.env ]]; then
  cp docker/deploy.env.example docker/deploy.env
fi
compose=(docker compose --project-directory "$ROOT" --env-file "$ROOT/docker/deploy.env" -f "$ROOT/compose.yaml")
case "${1:-status}" in
  deploy)
    "${compose[@]}" build app
    "${compose[@]}" up -d --no-build --wait --wait-timeout 90 app
    ;;
  restart)
    "${compose[@]}" up -d --no-build --force-recreate --wait --wait-timeout 90 app
    ;;
  start) "${compose[@]}" up -d --no-build --wait --wait-timeout 90 app ;;
  stop) "${compose[@]}" stop app ;;
  status) "${compose[@]}" ps app ;;
  logs) "${compose[@]}" logs --tail=100 -f app ;;
  down) "${compose[@]}" down ;;
  config) "${compose[@]}" config --quiet ;;
  *) printf 'Usage: %s {deploy|restart|start|stop|status|logs|down|config}\n' "$0" >&2; exit 2 ;;
esac
