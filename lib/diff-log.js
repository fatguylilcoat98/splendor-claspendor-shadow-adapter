'use strict';

const fs = require('fs');
const path = require('path');

let pgPool = null;
function getPgPool() {
  if (pgPool) return pgPool;
  // Lazy-required so missing `pg` only errors when the postgres sink is
  // actually selected; the default jsonl/stdout paths never need it.
  const { Pool } = require('pg');
  pgPool = new Pool({ connectionString: process.env.DATABASE_URL });
  return pgPool;
}

async function writeDiff(entry) {
  const sink = (process.env.DIFF_LOG_SINK || 'jsonl').toLowerCase();
  const line = JSON.stringify(entry);
  switch (sink) {
    case 'stdout':
      process.stdout.write(line + '\n');
      return;
    case 'jsonl': {
      const p = process.env.DIFF_LOG_PATH || './diff.jsonl';
      await fs.promises
        .mkdir(path.dirname(p), { recursive: true })
        .catch(() => {});
      await fs.promises.appendFile(p, line + '\n');
      return;
    }
    case 'postgres': {
      const pool = getPgPool();
      await pool.query(
        'INSERT INTO claspendor_shadow_diff (entry) VALUES ($1::jsonb)',
        [line],
      );
      return;
    }
    default:
      throw new Error(`unknown DIFF_LOG_SINK: ${sink}`);
  }
}

module.exports = { writeDiff };
