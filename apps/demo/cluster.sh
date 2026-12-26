#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
FOLDER=$(pwd -P)
NAME=demo-cluster$(LC_ALL=C tr -c 'A-Za-z0-9\n' '-' <<<"$FOLDER")-$(cksum <<<"$FOLDER" | cut -d ' ' -f 1)
IMAGES=(postgres:17-alpine node:26-slim)
SERVER=demo-server
RUNNERS=demo-local-runners
RECORDS=demo-recordspostgres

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

sql() {
	local database=$1 statement commands=(--command 'SET client_min_messages = warning')
	shift
	for statement in "$@"; do commands+=(--command "$statement"); done
	inside exec "$(inside ps --quiet --filter "name=$RECORDS")" \
		psql --username postgres --dbname "$database" --no-psqlrc --quiet --tuples-only --no-align \
		--set ON_ERROR_STOP=1 "${commands[@]}"
}

awake() {
	local tries=60
	docker start "$NAME" >/dev/null
	until sql postgres 'SELECT 1' >/dev/null 2>&1; do
		[ $((tries -= 1)) -gt 0 ] || fail "Postgres does not answer. 'docker exec $NAME docker service ls' shows its state."
		sleep 1
	done
}

pending() {
	sql cluster "SELECT concat_ws(', ',
		(SELECT nullif(count(*), 0) || ' messages' FROM cluster_messages WHERE NOT processed),
		(SELECT nullif(count(*), 0) || ' deliveries' FROM alchemy_domain_objects WHERE starts_with(key, 'outbox:')),
		(SELECT nullif(count(*), 0) || ' projected events' FROM alchemy_domain_objects
			WHERE starts_with(key, 'in:') AND split_part(object, '/', 2) LIKE '%Projection'))"
}

rest() {
	local end=$((SECONDS + $1)) left
	until left=$(pending) && [ -z "$left" ]; do
		[ "$SECONDS" -lt "$end" ] || fail "The demo was still busy after $1 s: ${left:-Postgres does not answer}. $2"
		sleep 1
	done
}

scale() {
	inside service scale --detach "$(inside service ls --quiet --filter "name=$SERVER")=$1" "$RUNNERS=$2" >/dev/null
}

halt() {
	local tries=100 left
	scale 0 0
	while :; do
		left=$(inside ps --quiet --filter "name=$SERVER" --filter "name=$RUNNERS")
		[ -n "$left" ] || break
		[ $((tries -= 1)) -gt 0 ] || fail 'The server and the runners did not stop.'
		xargs docker exec "$NAME" docker kill <<<"$left" >/dev/null 2>&1 || true
	done
	sql postgres "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = 'cluster'" >/dev/null
}

launch() {
	sql cluster 'DELETE FROM cluster_runners'
	scale 1 2
}

recover() {
	echo 'Nothing was changed. The demo is starting again.' >&2
	awake
	launch
}

alone() {
	exec 9<cluster.sh
	perl -MFcntl=:flock -e 'open my $script, "<&=9"; exit !flock $script, LOCK_EX | LOCK_NB' ||
		fail 'Another snapshot or restore is running in this folder. Nothing was changed.'
}

finish() {
	echo 'The demo is off for a few seconds. Ctrl-C does not end this step.'
	trap '' INT
	set -m
	"$@" </dev/null &
	wait $!
}

replace() {
	sql postgres 'DROP DATABASE IF EXISTS old' 'DROP DATABASE IF EXISTS new' \
		"CREATE DATABASE new TEMPLATE $2 STRATEGY file_copy" \
		"DO \$\$ BEGIN
			IF EXISTS (SELECT FROM pg_database WHERE datname = '$1') THEN
				ALTER DATABASE $1 RENAME TO old;
			END IF;
			ALTER DATABASE new RENAME TO $1;
		END \$\$"
}

answer() {
	local port id asked='' tries=300
	port=$(docker port "$NAME" 8080/tcp)
	for id in {1..100}; do
		asked+="{\"_tag\":\"Request\",\"id\":\"$id\",\"tag\":\"BookingRecord\",\"payload\":{\"input\":{\"bookingId\":\"$id\"}},\"headers\":[[\"session\",\"1:cluster\"]]}"$'\n'
	done
	until [ "$(curl --silent --max-time 60 --data-binary "$asked" "http://$port/api" | grep -c '"_tag":"Success"')" = 100 ]; do
		[ $((tries -= 1)) -gt 0 ] || fail "The demo does not answer. 'docker exec $NAME docker service logs <name>' shows why."
		sleep 0.2
	done
}

start() {
	trap 'exit 130' INT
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
			scale 1 "$loading" &&
			seeded=$(curl --silent --show-error --fail --request POST \
				--max-time 300 --retry 60 --retry-delay 1 --retry-max-time 600 --retry-all-errors "http://127.0.0.1:$port/seed")
	} || {
		inside service ls >&2
		fail "The demo did not come up. 'docker exec $NAME docker service logs <name>' shows what a service in the list wrote."
	}
	rest 1800 'Start again.'
	if [ "$loading" != 2 ]; then
		halt
		launch
	fi
	answer
	echo "The demo runs at http://127.0.0.1:$port with $seeded."
}

stop() {
	remove
	echo 'The demo is stopped, and its data is gone.'
}

snapshot() {
	awake
	[ -n "$(sql cluster "SELECT to_regclass('\"BookingIndex\"')")" ] ||
		fail "The demo holds no bookings. 'bun run cluster:start' starts it again and loads them."
	rest 60 'Nothing was changed.'
	finish save
}

save() {
	local left
	trap recover EXIT
	halt
	left=$(pending)
	[ -z "$left" ] || fail "A change came in at the last moment: $left."
	sql cluster 'VACUUM ANALYZE'
	replace snapshot cluster
	trap - EXIT
	launch
	answer
	echo "The snapshot is taken. 'bun run cluster:restore' brings this state back."
}

restore() {
	local found
	awake
	found=$(sql postgres "SELECT datname FROM pg_database WHERE datname = 'snapshot'")
	[ -n "$found" ] || fail "There is no snapshot. 'bun run cluster:snapshot' takes one."
	finish revert
}

revert() {
	trap recover EXIT
	halt
	replace cluster snapshot
	trap - EXIT
	launch
	answer
	echo 'The demo is back at its snapshot. Reload open pages.'
}

case "${1:-}" in
start) "$@" ;;
stop | snapshot | restore)
	trap 'exit 130' INT
	[ -n "$(demo)" ] || fail 'No demo was started from this folder.'
	[ "$1" = stop ] || alone
	"$1"
	;;
*) fail 'Say start, stop, snapshot or restore.' ;;
esac
