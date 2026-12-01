#!/usr/bin/env bash
# Pauses the MongoDB container while the app serves traffic, then resumes it, and records how each
# endpoint behaves second by second. Local only.
# Usage: ops/chaos-mongo.sh <app-url> <mongo-container> [pause-seconds]
set -u
url=$1; box=$2; secs=${3:-10}
dir=$(mktemp -d)
sample() { # name path
  end=$((SECONDS + secs + 20))
  while [ $SECONDS -lt $end ]; do
    echo "$(date +%s) $(curl -s -o /dev/null -m 4 -w '%{http_code}' "$url$2")" >> "$dir/$1"; sleep 0.5
  done
}
sample ready /health/ready & sample live /health/live & sample homes /homes &
sleep 5; echo "pausing $box for ${secs}s"; docker pause "$box" >/dev/null
sleep "$secs"; docker unpause "$box" >/dev/null; echo "resumed"
wait
for n in live ready homes; do
  echo "== $n (status: samples)"; awk '{print $2}' "$dir/$n" | sort | uniq -c | sort -rn | tr '\n' ';'; echo
  echo "   order:"; awk '{print $2}' "$dir/$n" | uniq -c | tr '\n' ';'; echo
done
rm -rf "$dir"
