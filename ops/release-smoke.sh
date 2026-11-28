#!/usr/bin/env bash
# CI only. The replica set and named database are disposable fixtures.
set -eu
name="stays_smoke_${GITHUB_RUN_ID:-$$}"
uri="mongodb://127.0.0.1:27017/$name?replicaSet=rs0"
docker run --rm --network host -e MONGODB_URI="$uri" stays:test node scripts/migrate.js --apply
docker compose exec -T mongo mongosh --quiet "$name" < ops/smoke-data.js
docker compose exec -T mongo mongodump --db "$name" --archive > "/tmp/$name.archive"
docker compose exec -T mongo mongorestore --archive --nsFrom "$name.*" --nsTo "${name}_restore.*" < "/tmp/$name.archive"
docker compose exec -T mongo mongosh --quiet --eval "if (!db.getSiblingDB('${name}_restore').schema_versions.findOne({_id:'booking-v1'})) quit(1)"
docker run --rm --network host -e MONGODB_URI="mongodb://127.0.0.1:27017/${name}_restore?replicaSet=rs0" stays:test node scripts/check-inventory.js
container=$(docker run -d --network host --name "$name" -e PORT=3319 -e MONGODB_URI="$uri" -e PUBLIC_ORIGIN=https://staging.invalid -e SESSION_SECRET=only-for-this-isolated-release-smoke-test -e MAIL_FROM=nobody@example.invalid -e RESEND_API_KEY=test -e CLOUDINARY_CLOUD_NAME=test -e CLOUDINARY_API_KEY=test -e CLOUDINARY_API_SECRET=test stays:test)
trap 'docker rm -f "$container" >/dev/null; rm -f "/tmp/$name.archive"' EXIT
for attempt in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:3319/health/ready; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:3319/homes >/dev/null
python3 ops/load.py http://127.0.0.1:3319
docker restart "$container" >/dev/null
curl --retry 20 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:3319/health/ready
