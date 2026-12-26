#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
FOLDER=$(pwd -P)

fail() {
	echo "$1" >&2
	exit 1
}

demo() {
	docker ps --all --quiet --filter "label=demo.cluster=$FOLDER" || fail 'Docker does not answer. Install it, start its daemon, and try again.'
}

inside() {
	docker exec "$ID" docker "$@"
}

create() {
	rm -rf .alchemy
	ID=$(docker create --privileged --label "demo.cluster=$FOLDER" \
		--publish "127.0.0.1:$PORT:8080" --publish 127.0.0.1::2376 \
		--volume "$FOLDER/dist:$FOLDER/dist:ro" \
		docker:29.10.2-dind)
	docker start "$ID" >/dev/null || {
		docker rm --volumes "$ID" >/dev/null
		fail "Docker could not start the demo. If port $PORT is in use, set DEMO_PORT to a free one."
	}
}

start() {
	ID=$(demo)
	PORT=${DEMO_PORT:-8080}
	if [ -n "$ID" ]; then
		PORT=$(docker inspect --format '{{(index (index .HostConfig.PortBindings "8080/tcp") 0).HostPort}}' "$ID")
		[ "${DEMO_PORT:-$PORT}" = "$PORT" ] || fail "The demo is on port $PORT. Stop it before you start it on another one."
	fi
	bunx vite build --logLevel error
	if [ -n "$ID" ]; then docker start "$ID" >/dev/null; else create; fi

	local tries=60
	until inside info >/dev/null 2>&1; do
		[ $((tries -= 1)) -gt 0 ] || fail "The demo's own Docker does not answer. 'docker logs $ID' shows why."
		sleep 1
	done
	[ "$(inside info --format '{{.Swarm.LocalNodeState}}')" = active ] || inside swarm init --advertise-addr 127.0.0.1 >/dev/null

	local home=$FOLDER/.alchemy/home
	rm -rf "$home"
	mkdir -p "$home"
	docker cp --quiet "$ID:/certs/client" "$home/certs"
	env -i HOME="$home" PATH="$FOLDER/node_modules/.bin:$PATH" LANG=C.UTF-8 CI=1 \
		DOCKER_HOST="tcp://$(docker port "$ID" 2376/tcp)" DOCKER_TLS_VERIFY=1 DOCKER_CERT_PATH="$home/certs" \
		ALCHEMY_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 \
		alchemy deploy --yes --no-input --stage local ||
		fail "The deploy ended early. 'docker exec $ID docker service ls' shows how far it came. Stop the demo before the next start."
	curl --silent --show-error --fail --output /dev/null \
		--max-time 60 --retry 60 --retry-delay 1 --retry-max-time 120 --retry-all-errors "http://127.0.0.1:$PORT/"
	echo "The demo runs at http://127.0.0.1:$PORT"
}

stop() {
	ID=$(demo)
	[ -n "$ID" ] || fail 'No demo was started from this folder.'
	docker rm --force --volumes "$ID" >/dev/null
	rm -rf .alchemy
	echo 'The demo is stopped, and its data is gone.'
}

case "${1:-}" in
start | stop) "$1" ;;
*) fail 'Say start or stop.' ;;
esac
