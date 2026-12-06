# observability

Local infrastructure configuration for ReplayDB observability services managed by `docker-compose.yml`.

## Subfolders

| Folder | Purpose |
|---|---|
| `prometheus` | Scrape configuration (`prometheus.yml`) for the local `replaydb_prometheus` container. |

*(Application-level logging, metrics, and OpenTelemetry tracing code lives under `src/observability/`.)*
