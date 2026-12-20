#!/usr/bin/env bash
# Run only disposable synthetic DB and API on a dedicated internal Docker network.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
charset="${1:-}"
case "$charset" in latin1|utf8mb4) ;; *) echo 'Use latin1 or utf8mb4'; exit 2;; esac
uid="$(openssl rand -hex 12)"
net="cto-ci-$uid"
db="cto-ci-db-$uid"
testct="cto-ci-test-$uid"
tag="cto-ci-api:$uid"
label="cto-ci.fixture=$uid"
cleanup() {
  set +e
  for ct in "$testct" "$db"; do
    if [[ "$(docker container inspect --format '{{index .Config.Labels "cto-ci.fixture"}}' "$ct" 2>/dev/null)" == "$uid" ]]; then
      docker rm -fv "$ct" >/dev/null
    fi
  done
  if [[ "$(docker network inspect --format '{{index .Labels "cto-ci.fixture"}}' "$net" 2>/dev/null)" == "$uid" ]]; then
    docker network rm "$net" >/dev/null
  fi
  docker image rm "$tag" >/dev/null 2>&1 || true
}
trap cleanup EXIT
export MYSQL_ROOT_PASSWORD="$(openssl rand -hex 24)"
export MYSQL_DATABASE=cto_security_test MYSQL_USER=cto10_lab MYSQL_PASSWORD="$(openssl rand -hex 24)"
export DB_HOST=127.0.0.1 DB_PORT=43357 DB_NAME=cto_security_test DB_USER=cto10_lab DB_PASSWORD="$MYSQL_PASSWORD" CTO10_WEB=0
docker pull mysql:5.7.44
docker build --pull --tag "$tag" .
docker network create --internal --label "$label" "$net" >/dev/null
docker run -d --pull=never --name "$db" --label "$label" --network "$net" \
  --tmpfs /var/lib/mysql:rw,nosuid,nodev,size=768m \
  -e MYSQL_ROOT_PASSWORD -e MYSQL_DATABASE -e MYSQL_USER -e MYSQL_PASSWORD \
  mysql:5.7.44 --port=43357 --character-set-server="$charset" >/dev/null
ready=0
for _ in $(seq 1 50); do
  if docker exec "$db" sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --protocol=TCP --host=127.0.0.1 --port=43357 --connect-timeout=2 --user=cto10_lab --batch --skip-column-names --execute "SELECT 1"' 2>/dev/null | grep -qx 1; then
    ready=1
    break
  fi
  sleep 2
done
[[ "$ready" == 1 ]] || { echo 'Disposable database not ready'; exit 1; }
# Test code is mounted read-only and has no access to the runner's credentials
# or any external service; network namespace belongs only to the fixture DB.
docker run --rm --pull=never --name "$testct" --label "$label" \
  --network "container:$db" --security-opt no-new-privileges --cap-drop ALL \
  --mount "type=bind,src=$PWD/test,dst=/app/test,readonly" \
  -e DB_HOST -e DB_PORT -e DB_NAME -e DB_USER -e DB_PASSWORD -e CTO10_WEB \
  --entrypoint node "$tag" /app/test/cto10-http.cjs
