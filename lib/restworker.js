
'use strict';

// TopChat Supabase REST database worker.
// Uses Supabase RPC functions with the secret key.

const { workerData, parentPort } = require('node:worker_threads');

const { sab, port, url, key, pubKey, timeout } = workerData;
const sig = new Int32Array(sab);

// Authentication headers.
// New Supabase keys use apikey; legacy JWT keys also use Bearer.
const hdr = (k) => ({
  'Content-Type': 'application/json',
  apikey: k,
  ...(k.startsWith('eyJ')
    ? { Authorization: 'Bearer ' + k }
    : {})
});

// Notify the main thread that a request has completed.
const done = (m) => {
  port.postMessage(m);
  Atomics.store(sig, 0, 1);
  Atomics.notify(sig, 0);
};

// Execute a Supabase RPC request.
async function rpc(fn, body, k = key) {
  let r;

  try {
    r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: hdr(k),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    });
  } catch (e) {
    const err = new Error(
      'Could not reach Supabase (' +
      (e.cause?.code || e.name) +
      ')'
    );

    err.code = 'DB_UNREACHABLE';
    throw err;
  }

  const responseText = await r.text();

  let j = null;

  try {
    j = responseText ? JSON.parse(responseText) : null;
  } catch {
    // Response was not JSON.
  }

  if (!r.ok) {
    const err = new Error(
      (j && (j.message || j.hint)) ||
      `Supabase returned HTTP ${r.status}`
    );

    err.status = r.status;
    err.code = j && j.code;
    err.detail = j && j.details;

    throw err;
  }

  return j;
}

// Convert database errors into normal JavaScript errors.
const fail = (j) => Object.assign(
  new Error(j.message || 'Database error'),
  {
    code: j.code,
    detail: j.detail,
    constraint: j.constraint
  }
);

// Safely send error details to the main thread.
const errOf = (e) => ({
  message: String(e?.message || e),
  code: e?.code,
  detail: e?.detail,
  constraint: e?.constraint,
  status: e?.status
});

// Handle requests from pgdb.js.
parentPort.on('message', async (req) => {
  try {

    // --------------------------------------------------
    // INITIAL CONNECTION AND SECURITY CHECK
    // --------------------------------------------------

    if (req.kind === 'connect') {

      console.log('[TopChat DB] Starting Supabase connection...');
      console.log('[TopChat DB] Testing secret-key authentication...');

      let secretResponse;

      try {
        secretResponse = await rpc('tc_ping', {});
      } catch (e) {

        console.error(
          '[TopChat DB] Secret-key ping failed:',
          e.message
        );

        if (e.status === 404 || e.code === 'PGRST202') {
          throw new Error(
            'The TopChat database functions are not installed. ' +
            'Open Supabase SQL Editor, run supabase/SETUP_ALL.sql, ' +
            'then restart TopChat.'
          );
        }

        if (e.status === 401 || e.status === 403) {
          throw new Error(
            'Supabase rejected SUPABASE_SECRET_KEY. ' +
            'Check the Supabase URL and secret key.'
          );
        }

        throw e;
      }

      console.log(
        '[TopChat DB] Secret-key authentication succeeded.'
      );

      console.log(
        '[TopChat DB] tc_ping response:',
        secretResponse
      );

      // Check that the publishable key cannot execute
      // privileged database functions.
      if (pubKey) {

        console.log(
          '[TopChat DB] Starting publishable-key security check...'
        );

        let open = false;

        try {
          const publicResponse = await rpc(
            'tc_ping',
            {},
            pubKey
          );

          open = !!(publicResponse && publicResponse.ok);

          console.log(
            '[TopChat DB] Publishable-key check response:',
            publicResponse
          );

        } catch (e) {

          open = false;

          console.log(
            '[TopChat DB] Publishable-key access rejected:',
            e.message,
            'HTTP:',
            e.status || 'N/A',
            'Code:',
            e.code || 'N/A'
          );
        }

        if (open) {
          throw new Error(
            'SECURITY: the publishable key can call tc_ping. ' +
            'Re-run supabase/SETUP_ALL.sql to revoke public access.'
          );
        }

        console.log(
          '[TopChat DB] Publishable-key security check passed.'
        );
      }

      console.log(
        '[TopChat DB] Supabase connection established successfully.'
      );

      return done({ ok: true });
    }

    // --------------------------------------------------
    // CLOSE
    // --------------------------------------------------

    if (req.kind === 'close') {
      return done({ ok: true });
    }

    // --------------------------------------------------
    // QUERY
    // --------------------------------------------------

    if (req.kind === 'query') {

      const j = await rpc('tc_query', {
        p_sql: req.sql,
        p_params: req.params,
        p_kind: req.mode
      });

      if (!j.ok) {
        throw fail(j);
      }

      return done({
        ok: true,
        rows: j.rows,
        count: j.count
      });
    }

    // --------------------------------------------------
    // TRANSACTION
    // --------------------------------------------------

    if (req.kind === 'tx') {

      const j = await rpc('tc_tx', {
        p_stmts: req.stmts,
        p_commit: !!req.commit
      });

      if (!j.ok) {
        throw fail(j);
      }

      return done({
        ok: true,
        results: j.results
      });
    }

    // --------------------------------------------------
    // EXECUTE
    // --------------------------------------------------

    if (req.kind === 'exec') {

      const j = await rpc('tc_exec', {
        p_sql: req.sql
      });

      if (!j.ok) {
        throw fail(j);
      }

      return done({
        ok: true,
        results: []
      });
    }

    // --------------------------------------------------
    // UNKNOWN REQUEST
    // --------------------------------------------------

    return done({
      error: {
        message: 'Unknown database request: ' + req.kind
      }
    });

  } catch (e) {

    console.error(
      '[TopChat DB] Worker request failed:',
      e.message
    );

    return done({
      error: errOf(e)
    });
  }
});
