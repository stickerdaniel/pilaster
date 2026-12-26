#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

LABEL=demo.cluster
BRIDGE=docker_gwbridge
export DEMO_PORT="${DEMO_PORT:-8080}"

fail() {
	echo "$1" >&2
	exit 1
}

is_ours() {
	[ "$(docker network inspect "$BRIDGE" --format "{{index .Labels \"$LABEL\"}}" 2>/dev/null)" = yes ]
}

alchemy() {
	local home code=0
	home=$(mktemp -d)
	env -i HOME="$home" PATH="$PWD/node_modules/.bin:$PATH" LANG=C.UTF-8 CI=1 \
		${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} DEMO_PORT="$DEMO_PORT" \
		ALCHEMY_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 \
		timeout --kill-after=10 300 alchemy "$@" --yes --no-input --stage local || code=$?
	rm -rf "$home"
	return "$code"
}

start() {
	local state
	state=$(docker info --format '{{.Swarm.LocalNodeState}}') || fail 'Docker does not answer. Install it, start its daemon, and try again.'
	if ! is_ours; then
		[ "$state" = inactive ] || fail 'A swarm is active that this command did not start. Leave it alone, or run the demo on another machine.'
		! (: <"/dev/tcp/127.0.0.1/$DEMO_PORT") 2>/dev/null || fail "Port $DEMO_PORT is in use. Set DEMO_PORT to a free one."
		docker network create "$BRIDGE" --driver bridge --label "$LABEL=yes" \
			--opt com.docker.network.bridge.name="$BRIDGE" \
			--opt com.docker.network.bridge.enable_icc=false \
			--opt com.docker.network.bridge.enable_ip_masquerade=true \
			--opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 >/dev/null
	fi
	[ "$state" = active ] || docker swarm init --advertise-addr 127.0.0.1 --listen-addr 127.0.0.1:2377 >/dev/null
	bunx vite build --logLevel warn
	alchemy deploy || fail "The deploy ended early. 'docker service ls' and 'docker service logs' show why. Stop the demo before the next start."
	curl --silent --show-error --fail --output /dev/null \
		--max-time 60 --retry 60 --retry-delay 1 --retry-max-time 120 --retry-all-errors "http://127.0.0.1:$DEMO_PORT/"
	echo "The demo runs at http://127.0.0.1:$DEMO_PORT"
	echo 'While it runs, Docker keeps UDP port 4789 of the swarm open on every network interface.'
}

stop() {
	is_ours || fail 'This command started no swarm here.'
	alchemy destroy
	docker swarm leave --force >/dev/null
	docker network rm "$BRIDGE" >/dev/null
	rm -rf .alchemy
	echo 'The demo is stopped, and its data is gone.'
}

case "${1:-}" in
start | stop) "$1" ;;
*) fail 'Say start or stop.' ;;
esac
