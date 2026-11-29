#!/usr/bin/env bash
# CI only. The replica set and named database are disposable fixtures.
set -eu
image=${STAYS_SMOKE_IMAGE:-stays:test}
name="stays_smoke_$(date +%s)_$$"
archive=$(mktemp /tmp/stays-smoke.XXXXXX)
container=''
cleanup() {
  if [ -n "$container" ]; then docker rm -f "$container" >/dev/null; fi
  rm -f "$archive"
  docker compose exec -T mongo mongosh --quiet --eval "db.getSiblingDB('$name').dropDatabase(); db.getSiblingDB('${name}_restore').dropDatabase()" >/dev/null
}
trap cleanup EXIT
uri="mongodb://127.0.0.1:27017/$name?replicaSet=rs0"
docker run --rm --network host -e MONGODB_URI="$uri" "$image" node scripts/migrate.js --apply
docker compose exec -T mongo mongosh --quiet "$name" < ops/smoke-data.js
docker compose exec -T mongo mongodump --db "$name" --archive > "$archive"
docker compose exec -T mongo mongorestore --archive --nsFrom "$name.*" --nsTo "${name}_restore.*" < "$archive"
docker compose exec -T mongo mongosh --quiet --eval "if (!db.getSiblingDB('${name}_restore').schema_versions.findOne({_id:'listing-gallery-v2'})) quit(1)"
docker compose exec -T mongo mongosh --quiet --eval "const h=db.getSiblingDB('${name}_restore').homes.findOne({'photos.1':{\$exists:true}}); if (!h || h.photos.length!==2 || h.photos[0].caption!=='Balcony' || h.photos[1].caption!=='Courtyard' || h.photo.public_id!==h.photos[0].public_id) quit(1)"
docker compose exec -T mongo mongosh --quiet --eval "const r=db.getSiblingDB('${name}_restore');const c=r.paymentcaptures.findOne({_id:'pay_restorefixture'});if (!c || c.state!=='refund-pending' || !r.jobs.findOne({kind:'refund','payload.paymentId':c._id}) || r.nights.findOne({bookingId:c.bookingId})) quit(1)"
docker run --rm --network host -e MONGODB_URI="mongodb://127.0.0.1:27017/${name}_restore?replicaSet=rs0" "$image" node scripts/check-inventory.js
container=$(docker run -d --network host --name "$name" -e PORT=3319 -e MONGODB_URI="$uri" -e PUBLIC_ORIGIN=https://staging.invalid -e SESSION_SECRET=only-for-this-isolated-release-smoke-test -e MAIL_FROM=nobody@example.invalid -e RESEND_API_KEY=test -e CLOUDINARY_CLOUD_NAME=test -e CLOUDINARY_API_KEY=test -e CLOUDINARY_API_SECRET=test "$image")
for attempt in $(seq 1 40); do
  if curl -fsS http://127.0.0.1:3319/health/ready; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:3319/homes >/dev/null
python3 ops/load.py http://127.0.0.1:3319
docker restart "$container" >/dev/null
curl --retry 20 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:3319/health/ready
