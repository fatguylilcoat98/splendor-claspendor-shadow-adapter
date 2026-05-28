'use strict';

const crypto = require('crypto');
const path = require('path');
const { translateIntent } = require('./translate-intent');
const { decisionToClaspionShape } = require('./translate-verdict');
const { writeDiff } = require('./diff-log');

let _classifier = null;
function getClassifier() {
  if (_classifier) return _classifier;
  const cpath = process.env.CLASPENDOR_PATH || './clasp-endor';
  const mod = require(path.resolve(cpath, 'src/governance'));
  if (typeof mod.classifyExecutionIntent !== 'function') {
    throw new Error(
      `clasp-endor at ${cpath} does not export classifyExecutionIntent`,
    );
  }
  _classifier = mod.classifyExecutionIntent;
  return _classifier;
}

function shadowEnabled() {
  return process.env.CLASPENDOR_SHADOW_ENABLED !== 'false';
}

async function callClaspion(req) {
  const url = process.env.CLASPION_UPSTREAM_URL;
  if (!url) {
    throw new Error('CLASPION_UPSTREAM_URL not set');
  }
  const endpoint = `${url.replace(/\/+$/, '')}/api/v1/governance/validate`;
  const t0 = Date.now();
  const upstream = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(req.headers.authorization
        ? { Authorization: req.headers.authorization }
        : {}),
    },
    body: JSON.stringify(req.body),
  });
  const latency_ms = Date.now() - t0;
  const status = upstream.status;
  const bodyText = await upstream.text();
  let body = null;
  try {
    body = bodyText ? JSON.parse(bodyText) : null;
  } catch (_) {
    body = null;
  }
  const retryAfter = upstream.headers.get('retry-after');
  return { status, body, bodyText, retryAfter, latency_ms };
}

function callClaspendor(splendorBody) {
  const t0 = Date.now();
  try {
    const translation = translateIntent(
      splendorBody.intent || {},
      splendorBody.thought || {},
    );
    if (!translation.matched) {
      return {
        matched: false,
        splendor_intent_type: translation.splendorType,
        latency_ms: Date.now() - t0,
      };
    }
    const decision = getClassifier()(translation.claspendorIntent);
    return {
      matched: true,
      splendor_intent_type: translation.splendorType,
      claspendor_intent: translation.claspendorIntent,
      decision: {
        decision: decision.decision,
        reason: decision.reason,
        policy_ref: decision.policyRef,
        intent_type: decision.intentType,
      },
      would_have_shipped: decisionToClaspionShape(decision),
      latency_ms: Date.now() - t0,
    };
  } catch (err) {
    return {
      matched: false,
      error: String((err && err.message) || err),
      latency_ms: Date.now() - t0,
    };
  }
}

function classifyAgreement(claspionStatus, claspionBody, claspendorResult) {
  if (!claspendorResult || !claspendorResult.matched) return 'claspendor_no_map';
  if (claspionStatus !== 200 || !claspionBody) return 'claspion_no_decision';
  const claspionAllow = !!claspionBody.allow;
  const claspendorAllow =
    claspendorResult.decision &&
    claspendorResult.decision.decision === 'admissible';
  return claspionAllow === claspendorAllow ? 'agree' : 'disagree';
}

async function proxy(req, res) {
  const body = req.body || {};
  const correlation_id =
    (body && typeof body.correlation_id === 'string' && body.correlation_id) ||
    crypto.randomUUID();

  const claspionPromise = callClaspion(req).catch((err) => ({
    status: 502,
    body: {
      error: 'upstream_unreachable',
      message: String((err && err.message) || err),
    },
    bodyText: null,
    retryAfter: null,
    latency_ms: 0,
    transportError: err,
  }));

  const claspendorPromise = shadowEnabled()
    ? Promise.resolve(callClaspendor(body))
    : Promise.resolve(null);

  const [claspionResult, claspendorResult] = await Promise.all([
    claspionPromise,
    claspendorPromise,
  ]);

  if (claspendorResult) {
    const agreement = classifyAgreement(
      claspionResult.status,
      claspionResult.body,
      claspendorResult,
    );
    const entry = {
      ts: new Date().toISOString(),
      correlation_id,
      splendor_intent_type: claspendorResult.splendor_intent_type || null,
      claspendor_intent_type:
        (claspendorResult.claspendor_intent &&
          claspendorResult.claspendor_intent.type) || null,
      claspion: {
        status: claspionResult.status,
        decision: (claspionResult.body && claspionResult.body.decision) || null,
        allow: claspionResult.body ? !!claspionResult.body.allow : null,
        basis_state:
          (claspionResult.body && claspionResult.body.basis_state) || null,
        conscience_name:
          (claspionResult.body && claspionResult.body.conscience_name) || null,
        latency_ms: claspionResult.latency_ms,
        transport_error: !!claspionResult.transportError,
      },
      claspendor: claspendorResult.matched
        ? {
            decision: claspendorResult.decision.decision,
            reason: claspendorResult.decision.reason,
            policy_ref: claspendorResult.decision.policy_ref,
            would_have_shipped: claspendorResult.would_have_shipped,
            latency_ms: claspendorResult.latency_ms,
          }
        : {
            decision: null,
            reason: claspendorResult.error
              ? 'translation_or_classifier_error'
              : 'no_translation_for_intent_type',
            error: claspendorResult.error || null,
            latency_ms: claspendorResult.latency_ms,
          },
      agreement,
    };
    // Telemetry must never break governance. Log diff write failures
    // and continue the proxy response unchanged.
    writeDiff(entry).catch((err) => {
      console.error('[adapter] diff log write failed:', err.message);
    });
  }

  if (claspionResult.retryAfter) {
    res.set('Retry-After', claspionResult.retryAfter);
  }
  res.status(claspionResult.status);
  if (claspionResult.body !== null) {
    res.json(claspionResult.body);
  } else {
    res.type('application/json').send(claspionResult.bodyText || '');
  }
}

module.exports = { proxy };
