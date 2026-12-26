#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
FOLDER=$(pwd -P)
NAME=demo-cluster$(LC_ALL=C tr -c 'A-Za-z0-9\n' '-' <<<"$FOLDER")-$(cksum <<<"$FOLDER" | cut -d ' ' -f 1)
IMAGES=(postgres:17-alpine node:26-slim)

fail() {
	echo "$1" >&2
	exit 1
}

demo() {
	docker ps --all --quiet --filter "name=^$NAME\$" || fail 'Docker does not answer. Install it, start its daemon, and try again.'
}

inside() {
	docker exec "$NAME" docker "$@"
}

remove() {
	docker rm --force --volumes "$NAME" >/dev/null
	rm -rf .alchemy
}

start() {
	trap 'exit 130' INT
	local id image port=${DEMO_PORT:-8080} home=$PWD/.alchemy/home tries=60 api
	id=$(demo)
	bunx vite build --logLevel error
	for image in "${IMAGES[@]}"; do
		docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
	done
	[ -z "$id" ] || remove
	docker create --privileged --name "$NAME" --add-host registry-1.docker.io:127.0.0.1 \
		--publish "127.0.0.1:$port:8080" --publish 127.0.0.1::2376 \
		--volume "$PWD/dist:/pages:ro" \
		docker:29.10.2-dind >/dev/null
	docker start "$NAME" >/dev/null || {
		remove
		fail "Docker could not start the demo. If port $port is in use, set DEMO_PORT to a free one."
	}
	until inside info >/dev/null 2>&1; do
		[ $((tries -= 1)) -gt 0 ] || fail "The demo's own Docker does not answer. 'docker logs $NAME' shows why."
		sleep 1
	done
	docker save "${IMAGES[@]}" | docker exec --interactive "$NAME" docker load >/dev/null
	inside swarm init --advertise-addr 127.0.0.1 >/dev/null

	rm -rf .alchemy
	mkdir -m 700 .alchemy
	mkdir "$home"
	docker cp --quiet "$NAME:/certs/client" "$home/certs"
	api=$(docker port "$NAME" 2376/tcp)
	{
		env -i HOME="$home" PATH="$PWD/node_modules/.bin:$PATH" LANG=C.UTF-8 CI=1 \
			DOCKER_HOST="tcp://$api" DOCKER_TLS_VERIFY=1 DOCKER_CERT_PATH="$home/certs" \
			ALCHEMY_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 \
			perl -e 'alarm 300; exec @ARGV' alchemy deploy --yes --no-input --stage local &&
			curl --silent --show-error --fail --output /dev/null \
				--max-time 60 --retry 60 --retry-delay 1 --retry-max-time 120 --retry-all-errors "http://127.0.0.1:$port/"
	} || {
		inside service ls >&2
		fail "The demo did not come up. 'docker exec $NAME docker service logs <name>' shows what a service in the list wrote."
	}
	echo "The demo runs at http://127.0.0.1:$port with fresh data."
}

stop() {
	local id
	id=$(demo)
	[ -n "$id" ] || fail 'No demo was started from this folder.'
	remove
	echo 'The demo is stopped, and its data is gone.'
}

case "${1:-}" in
start | stop) "$1" ;;
*) fail 'Say start or stop.' ;;
esac
