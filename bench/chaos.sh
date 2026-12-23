#!/usr/bin/env bash
# Kills and restarts parts of the running compose stack during a load run.
# Exits non-zero if any accepted event is lost.
set -euo pipefail

node bench/load.mjs --events="${EVENTS:-300000}" &
load=$!

step() { echo "--- $1"; shift; "$@"; }

sleep 3
step 'kill the consumers' docker compose kill -s KILL consumer
sleep 2
step 'start the consumers' docker compose start consumer
sleep 4
step 'restart Postgres' docker compose restart postgres
sleep 4
step 'restart RabbitMQ' docker compose restart rabbitmq

wait "$load"
