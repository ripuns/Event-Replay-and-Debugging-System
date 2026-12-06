# observability/prometheus

Configuration for the local Prometheus container (`replaydb_prometheus` in `docker-compose.yml`).

## Files

| File | Purpose | Why |
|---|---|---|
| `prometheus.yml` | Prometheus scrape config polling `host.docker.internal:3000/v1/metrics` every `5s` under job `replaydb-api`. | Allows the containerized Prometheus server to scrape the NestJS API running on the host (`npm run start:dev` or `npm run start:prod`). |

## Accessing Prometheus

1. Start infrastructure: `docker compose up -d`
2. Start the API: `npm run start:dev`
3. Open `http://localhost:9090` (check **Status → Targets** to confirm `replaydb-api` is `UP`).
