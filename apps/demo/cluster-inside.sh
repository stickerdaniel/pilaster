#!/bin/sh
set -eu
SERVER=demo-server
RUNNERS=demo-local-runners
RECORDS=demo-recordspostgres
LOADED=/loaded

fail() {
	echo "$1" >&2
	exit 1
}

sql() {
	local database=$1 statement
	shift
	for statement in "$@"; do
		shift
		set -- "$@" --command "$statement"
	done
	docker exec "$(docker ps --quiet --filter "name=$RECORDS")" \
		psql --username postgres --dbname "$database" --no-psqlrc --quiet --tuples-only --no-align \
		--set ON_ERROR_STOP=1 --command 'SET client_min_messages = warning' "$@"
}

awake() {
	local tries=60
	[ -f "$LOADED" ] || fail "The bookings are not loaded. 'bun run cluster:start' starts the demo again and loads them."
	until sql postgres 'SELECT 1' >/dev/null 2>&1; do
		[ $((tries -= 1)) -gt 0 ] || fail "Postgres does not answer. 'docker exec $NAME docker service ls' shows its state."
		sleep 1
	done
}

kept() {
	awake
	[ -n "$(sql postgres "SELECT datname FROM pg_database WHERE datname = 'snapshot'")" ] ||
		fail "There is no snapshot. 'bun run cluster:snapshot' takes one."
}

pending() {
	sql cluster "SELECT concat_ws(', ',
		(SELECT nullif(count(*), 0) || ' messages' FROM cluster_messages WHERE NOT processed),
		(SELECT nullif(count(*), 0) || ' deliveries' FROM alchemy_domain_objects WHERE starts_with(key, 'outbox:')),
		(SELECT nullif(count(*), 0) || ' projected events' FROM alchemy_domain_objects
			WHERE starts_with(key, 'in:') AND split_part(object, '/', 2) LIKE '%Projection'))"
}

rest() {
	local end left
	end=$(($(date +%s) + $1))
	until left=$(pending) && [ -z "$left" ]; do
		[ "$(date +%s)" -lt "$end" ] || fail "The demo was still busy after $1 s: ${left:-Postgres does not answer}. $2"
		sleep 1
	done
}

server() {
	docker service ls --quiet --filter "name=$SERVER"
}

scale() {
	docker service scale --detach "$(server)=$1" "$RUNNERS=$2" >/dev/null
}

starting() {
	docker service ps --format '{{.CurrentState}}' "$(server)" "$RUNNERS" |
		grep -E '^(New|Pending|Assigned|Accepted|Preparing|Ready|Starting)' || true
}

running() {
	docker ps --quiet --filter "name=$SERVER" --filter "name=$RUNNERS"
}

launch() {
	awake
	sql cluster 'DELETE FROM cluster_runners'
	scale 1 2
}

halt() {
	local end
	trap launch EXIT
	scale 0 0
	end=$(($(date +%s) + 60))
	while [ -n "$(starting)$(running)" ]; do
		[ "$(date +%s)" -lt "$end" ] || fail 'The server and the runners did not stop. Nothing was changed.'
		running | xargs docker kill >/dev/null 2>&1 || true
	done
	sql postgres "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = 'cluster'" >/dev/null
}

loaded() {
	rest 1800 'Start again.'
	touch "$LOADED"
	[ "$1" = 2 ] || halt
}

copy() {
	local left
	exec 9>/run/copy
	flock -n 9 || fail 'Another snapshot or restore is running. Nothing was changed.'
	echo 'The demo is off for a few seconds. Ctrl-C does not stop the copy.'
	halt
	if [ "$1" = cluster ]; then
		left=$(pending)
		[ -z "$left" ] || fail "A change came in at the last moment: $left. Nothing was changed."
		sql cluster 'VACUUM ANALYZE'
	fi
	sql postgres 'DROP DATABASE IF EXISTS old' 'DROP DATABASE IF EXISTS new' \
		"CREATE DATABASE new TEMPLATE $1 STRATEGY file_copy" \
		"DO \$\$ BEGIN
			IF EXISTS (SELECT FROM pg_database WHERE datname = '$2') THEN
				ALTER DATABASE $2 RENAME TO old;
			END IF;
			ALTER DATABASE new RENAME TO $2;
		END \$\$" || fail 'The copy failed. Nothing was changed.'
}

"$@"
