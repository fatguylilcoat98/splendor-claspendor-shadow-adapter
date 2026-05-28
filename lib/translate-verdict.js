'use strict';

const crypto = require('crypto');

// Renders a clasp-endor Decision into the CLASPION GovernanceVerdict
// JSON shape Splendor's client consumes. The adapter NEVER returns this
// to Splendor in shadow mode — Splendor always receives real CLASPION's
// verdict. This is included in the diff log under
// `claspendor.would_have_shipped` so an operator can see exactly what
// Splendor would have received if clasp-endor were the authority.
function decisionToClaspionShape(decision) {
  let mapped;
  let suggested_action = null;
  switch (decision.decision) {
    case 'admissible':
      mapped = 'ALLOW';
      break;
    case 'requires_review':
      mapped = 'BLOCK';
      suggested_action = 'queue_for_human_review';
      break;
    case 'inadmissible':
      mapped = 'BLOCK';
      break;
    default:
      mapped = 'ERROR';
  }
  return {
    decision: mapped,
    verdict_id: crypto.randomUUID(),
    reason: decision.reason || '',
    basis_state: 'CLASPENDOR_PURE',
    conscience_name: 'claspendor',
    failed_axes: [],
    suggested_action,
    metadata: {
      claspendor_intent_type: decision.intentType,
      policy_ref: decision.policyRef,
    },
    timestamp: Date.now() / 1000,
    allow: mapped === 'ALLOW',
  };
}

module.exports = { decisionToClaspionShape };
