'use strict';

// Maps Splendor's free-form intent.type values to clasp-endor's locked
// INTENT_TYPES enum. Values not in this map have no clasp-endor analog
// and are reported as `claspendor_no_map` in the diff log — that is the
// experiment's primary signal, not a bug.
const INTENT_MAP = Object.freeze({
  send_chat_response: 'response.deliver',
  response: 'response.deliver',
  memory_store: 'memory.candidate.create',
  memory_update: 'memory.supersede',
  memory_delete: 'memory.retract',
  voice_session: 'external.side_effect',
});

const VALID_PROVENANCE = new Set(['VERIFIED_FACT', 'USER_STATED', 'AI_INFERRED']);

function translateIntent(splendorIntent /* splendorThought reserved for future */) {
  const splendorType =
    splendorIntent && typeof splendorIntent.type === 'string'
      ? splendorIntent.type
      : null;
  const mappedType = splendorType ? INTENT_MAP[splendorType] : null;

  if (!mappedType) {
    return { matched: false, splendorType };
  }

  const claspendorIntent = { type: mappedType };

  if (mappedType === 'memory.candidate.create') {
    // Splendor's memory_store does not carry a clasp-endor provenance
    // class. Default to AI_INFERRED, which yields the conservative
    // requires_review verdict — the honest answer until Splendor's
    // memory write path is taught to tag provenance.
    const declared =
      splendorIntent && splendorIntent.data && splendorIntent.data.provenance;
    const provenance = VALID_PROVENANCE.has(declared) ? declared : 'AI_INFERRED';
    claspendorIntent.payload = { provenance };
  }

  return {
    matched: true,
    splendorType,
    claspendorIntent,
  };
}

module.exports = { translateIntent, INTENT_MAP };
