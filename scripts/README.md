# scripts

Utility and developer-workflow scripts for running and exercising the ReplayDB API locally.

## Files

| File | Purpose | Why |
|---|---|---|
| `resolve-ts-js-specifiers.js` | Node `-r` preload hook that resolves relative `.js` specifiers to sibling `.ts` files under `ts-node`. | Prisma 7's generated client (`src/generated/prisma/`) uses explicit `.js` extensions in relative imports (`nodenext` style), which `ts-node/register` does not strip on its own. Used by `start`, `start:dev`, and `start:debug` in `package.json`. |
| `exercise-api.mjs` | Zero-dependency automated walkthrough (`npm run demo:traffic`) that calls every `/v1` endpoint in order. | Populates Jaeger traces (`http://localhost:16686`) and Prometheus metrics (`http://localhost:9090` / `/v1/metrics`), including Postgres/Redis readiness, cache miss vs. hit, a 20-event auto-snapshot burst, and an async replay job. |

## Usage

```bash
npm run demo:traffic
```

Optional environment variables for `exercise-api.mjs`:
- `API_BASE_URL` (default: `http://localhost:3000`)
- `CORRELATION_ID` (default: `jaeger-walkthrough-<timestamp>`)
