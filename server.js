'use strict';

const express = require('express');
const { proxy } = require('./lib/proxy');

const app = express();

app.use(express.json({ limit: '256kb' }));

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    upstream: process.env.CLASPION_UPSTREAM_URL || null,
    shadow_enabled: process.env.CLASPENDOR_SHADOW_ENABLED !== 'false',
    claspendor_path: process.env.CLASPENDOR_PATH || './clasp-endor',
    diff_log_sink: process.env.DIFF_LOG_SINK || 'jsonl',
  });
});

app.post('/api/v1/governance/validate', proxy);

app.use((req, res) => {
  res.status(404).json({
    error: 'not_found',
    message:
      'This adapter only proxies POST /api/v1/governance/validate. ' +
      'Other CLASPION endpoints are not forwarded.',
  });
});

const port = Number(process.env.PORT || 8080);
app.listen(port, () => {
  console.log(`[adapter] listening on :${port}`);
  console.log(`[adapter] upstream: ${process.env.CLASPION_UPSTREAM_URL || '(unset)'}`);
  console.log(`[adapter] shadow_enabled: ${process.env.CLASPENDOR_SHADOW_ENABLED !== 'false'}`);
  console.log(`[adapter] diff_log_sink: ${process.env.DIFF_LOG_SINK || 'jsonl'}`);
});
