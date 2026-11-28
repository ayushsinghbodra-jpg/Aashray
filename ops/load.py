"""Read-only catalogue load check against a specified staging origin."""
import argparse
import concurrent.futures
import statistics
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("origin")
parser.add_argument("--requests", type=int, default=100)
parser.add_argument("--clients", type=int, default=5)
parser.add_argument("--p95-ms", type=float, default=1000)
args = parser.parse_args()
def read(_):
    start = time.monotonic()
    with urllib.request.urlopen(args.origin.rstrip("/") + "/homes", timeout=10) as response:
        if response.status != 200 or b"Find a home" not in response.read():
            raise RuntimeError("Catalogue failed")
    return (time.monotonic()-start)*1000

with concurrent.futures.ThreadPoolExecutor(args.clients) as executor:
    samples = list(executor.map(read, range(args.requests)))
p95 = statistics.quantiles(samples, n=100)[94]
print(f"{len(samples)} requests, {args.clients} clients, p95 {p95:.1f}ms")
raise SystemExit(int(p95 > args.p95_ms))
