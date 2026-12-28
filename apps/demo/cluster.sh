#!/bin/bash
set -euo pipefail
trap 'exit 130' INT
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

work() {
	docker exec --env NAME="$NAME" "$NAME" sh -c "$(<cluster-inside.sh)" cluster-inside "$@"
}

remove() {
	docker rm --force --volumes "$NAME" >/dev/null
	rm -rf .alchemy
}

answer() {
	local port id asked='' tries=300
	port=$(docker port "$NAME" 8080/tcp)
	for id in {1..100}; do
		asked+="{\"_tag\":\"Request\",\"id\":\"$id\",\"tag\":\"BookingRecord\",\"payload\":{\"input\":{\"bookingId\":\"$id\"}},\"headers\":[[\"session\",\"1:cluster\"]]}"$'\n'
	done
	until [ "$(curl --silent --max-time 60 --data-binary "$asked" "http://$port/api" | grep -c '"_tag":"Success"')" = 100 ]; do
		[ $((tries -= 1)) -gt 0 ] || fail "The demo does not answer. 'docker exec $NAME sh -c \"docker ps -aqf name=<name> | xargs -n 1 docker logs\"' shows why."
		sleep 0.2
	done
}

start() {
	local set=${1:-few} id image port=${DEMO_PORT:-8080} home=$PWD/.alchemy/home tries=60 api seeded loading=2
	case "$set" in
	few | S) ;;
	L) loading=5 ;;
	*) fail 'Say nothing for a few bookings, S for 1,000 or L for 37,000.' ;;
	esac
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
			DEMO_SET="$set" DEMO_REFERENCE="$(($(date +%s) / 3600 * 3600))000" \
			perl -e 'alarm 300; exec @ARGV' alchemy deploy --yes --no-input --stage local &&
			curl --silent --show-error --fail --output /dev/null \
				--max-time 60 --retry 60 --retry-delay 1 --retry-max-time 120 --retry-all-errors "http://127.0.0.1:$port/" &&
			echo 'Loading the bookings.' &&
			work scale 1 "$loading" &&
			seeded=$(curl --silent --show-error --fail --request POST \
				--max-time 300 --retry 60 --retry-delay 1 --retry-max-time 600 --retry-all-errors "http://127.0.0.1:$port/seed")
	} || {
		inside service ls >&2
		fail "The demo did not come up. 'docker exec $NAME sh -c \"docker ps -aqf name=<name> | xargs -n 1 docker logs\"' shows what a service in the list wrote."
	}
	work loaded "$loading"
	answer
	echo "The demo runs at http://127.0.0.1:$port with $seeded."
}

stop() {
	remove
	echo 'The demo is stopped, and its data is gone.'
}

snapshot() {
	docker start "$NAME" >/dev/null
	work awake
	work rest 60 'Nothing was changed.'
	work copy cluster snapshot
	answer
	echo "The snapshot is taken. 'bun run cluster:restore' brings this state back."
}

restore() {
	docker start "$NAME" >/dev/null
	work kept
	work copy snapshot cluster
	answer
	echo 'The demo is back at its snapshot. Reload open pages.'
}

case "${1:-}" in
start) "$@" ;;
stop | snapshot | restore)
	[ -n "$(demo)" ] || fail 'No demo was started from this folder.'
	"$1"
	;;
*) fail 'Say start, stop, snapshot or restore.' ;;
esac
