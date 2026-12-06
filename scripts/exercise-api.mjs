/* eslint-disable no-console */
'use strict';

/**
 * Automated end-to-end API walkthrough that exercises every endpoint in order
 * (health, org/project bootstrap, API keys, reducers, event appends,
 * auto-snapshot threshold burst, state reconstruction cache miss/hit/time-travel,
 * async replay job polling, and Prometheus metrics) so traces and metrics can
 * be inspected in Jaeger UI and /v1/metrics.
 */

const BASE_URL = (process.env.API_BASE_URL ?? 'http://localhost:3000').replace(
  /\/$/,
  '',
);
const CORRELATION_ID =
  process.env.CORRELATION_ID ?? `jaeger-walkthrough-${Date.now()}`;

async function request(method, path, { token, body, expectJson = true } = {}) {
  const headers = { 'x-correlation-id': CORRELATION_ID };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to reach ${BASE_URL}${path} (${message}). Is the API running (npm run start:dev)?`,
    );
  }

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${text}`);
  }

  console.log(`[${res.status}] ${method} ${path}`);
  return expectJson && text ? JSON.parse(text) : text;
}

async function main() {
  console.log(`Running API walkthrough against ${BASE_URL}`);
  console.log(`Correlation ID: ${CORRELATION_ID}\n`);

  // 1. Health & Readiness (Postgres + Redis spans)
  await request('GET', '/v1/health');
  await request('GET', '/v1/health/ready');

  // 2. Bootstrap Organization + First Project + API Key
  const bootstrap = await request('POST', '/v1/organizations', {
    body: {
      name: `Jaeger Demo Org ${Date.now()}`,
      firstProject: { name: 'Orders Primary' },
    },
  });
  const orgId = bootstrap.organization.id;
  const projectId = bootstrap.project.id;
  const primaryKey = bootstrap.apiKey.rawKey;

  await request('GET', `/v1/organizations/${orgId}`, { token: primaryKey });

  // 3. Projects & Additional API Key
  await request('GET', `/v1/projects/${projectId}`, { token: primaryKey });

  const second = await request('POST', `/v1/organizations/${orgId}/projects`, {
    token: primaryKey,
    body: { name: 'Billing Secondary' },
  });
  await request('GET', `/v1/projects/${second.project.id}`, {
    token: second.apiKey.rawKey,
  });

  const mintedKey = await request(
    'POST',
    `/v1/projects/${projectId}/api-keys`,
    {
      token: primaryKey,
      body: { name: 'Walkthrough Key' },
    },
  );
  const apiKey = mintedKey.rawKey;

  // 4. Event Reducers (set, append, merge) + list
  await request('POST', `/v1/projects/${projectId}/event-reducers`, {
    token: apiKey,
    body: {
      aggregateType: 'order',
      eventType: 'OrderCreated',
      operation: 'set',
    },
  });
  await request('POST', `/v1/projects/${projectId}/event-reducers`, {
    token: apiKey,
    body: {
      aggregateType: 'order',
      eventType: 'OrderItemAdded',
      operation: 'append',
      field: 'items',
    },
  });
  await request('POST', `/v1/projects/${projectId}/event-reducers`, {
    token: apiKey,
    body: {
      aggregateType: 'order',
      eventType: 'OrderShipped',
      operation: 'merge',
      field: 'shipping',
    },
  });
  await request('GET', `/v1/projects/${projectId}/event-reducers`, {
    token: apiKey,
  });

  // 5. Append Events + 20-event burst to trigger async BullMQ snapshot creation
  const e1 = await request('POST', `/v1/projects/${projectId}/events`, {
    token: apiKey,
    body: {
      aggregateType: 'order',
      aggregateKey: 'ord_demo_1',
      eventType: 'OrderCreated',
      eventVersion: 1,
      payload: { status: 'created', total: 100 },
      metadata: { source: 'exercise-script' },
    },
  });
  const aggregateId = e1.aggregateId;

  await request('POST', `/v1/projects/${projectId}/events`, {
    token: apiKey,
    body: {
      aggregateType: 'order',
      aggregateKey: 'ord_demo_1',
      eventType: 'OrderItemAdded',
      eventVersion: 1,
      payload: { sku: 'SKU-1', qty: 2 },
    },
  });
  await request('POST', `/v1/projects/${projectId}/events`, {
    token: apiKey,
    body: {
      aggregateType: 'order',
      aggregateKey: 'ord_demo_1',
      eventType: 'OrderShipped',
      eventVersion: 1,
      payload: { carrier: 'UPS', trackingId: '1Z999' },
    },
  });

  for (let i = 1; i <= 20; i += 1) {
    await request('POST', `/v1/projects/${projectId}/events`, {
      token: apiKey,
      body: {
        aggregateType: 'order',
        aggregateKey: 'ord_snap_burst',
        eventType: 'OrderCreated',
        eventVersion: 1,
        payload: { tick: i },
      },
    });
  }

  // 6. State Reconstruction: cache miss -> cache hit -> point-in-time query
  const stateMiss = await request(
    'GET',
    `/v1/projects/${projectId}/aggregates/${aggregateId}/state`,
    { token: apiKey },
  );
  console.log(
    '  Reconstructed state (cache miss):',
    JSON.stringify(stateMiss.state),
  );

  await request(
    'GET',
    `/v1/projects/${projectId}/aggregates/${aggregateId}/state`,
    { token: apiKey },
  );

  const stateAsOf = await request(
    'GET',
    `/v1/projects/${projectId}/aggregates/${aggregateId}/state?asOfSequence=2`,
    { token: apiKey },
  );
  console.log('  State asOfSequence=2:', JSON.stringify(stateAsOf.state));

  // 7. Async Replay Job (create + poll until completion)
  const job = await request('POST', `/v1/projects/${projectId}/replay-jobs`, {
    token: apiKey,
    body: { aggregateType: 'order' },
  });

  const deadline = Date.now() + 15000;
  let jobStatus = job;
  while (
    Date.now() < deadline &&
    jobStatus.status !== 'completed' &&
    jobStatus.status !== 'failed'
  ) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    jobStatus = await request(
      'GET',
      `/v1/projects/${projectId}/replay-jobs/${job.id}`,
      { token: apiKey },
    );
  }
  console.log('  Replay job status:', jobStatus.status);
  console.log('  Replay job result:', JSON.stringify(jobStatus.result));

  // 8. Prometheus Metrics
  const metrics = await request('GET', '/v1/metrics', { expectJson: false });
  const metricLines = metrics
    .split('\n')
    .filter(
      (line) =>
        line.startsWith('http_requests_total') ||
        line.startsWith('queue_depth'),
    );
  console.log(`\nMetrics sample (${metricLines.length} matching lines):`);
  console.log(metricLines.slice(0, 6).join('\n'));

  console.log(
    '\nDone! Open Jaeger UI at http://localhost:16686 (service: replaydb-api) to inspect traces.',
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
