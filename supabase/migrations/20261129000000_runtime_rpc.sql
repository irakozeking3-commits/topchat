-- TopChat runtime access over the Supabase REST API (PostgREST RPC).
-- The server holds ONLY the project URL + the secret key; it calls these functions with the secret key. They run SQL on its behalf.
-- SECURITY: they execute arbitrary SQL, so they must be callable by the service role ONLY. The REVOKEs below are essential;
-- the server also refuses to start if the publishable (anon) key can still call them.

CREATE TABLE IF NOT EXISTS tc_sql_migrations (name TEXT PRIMARY KEY, applied_at BIGINT NOT NULL DEFAULT (floor(extract(epoch from now()))::bigint));
ALTER TABLE tc_sql_migrations ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION tc_ping() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT jsonb_build_object('ok', true, 'version', 2) $$;

-- replaces $1..$n with safely quoted literals (quote_nullable). Two phases (placeholder -> marker -> literal) so a value that itself
-- contains text like $2 (e.g. a password hash) is never re-substituted.
CREATE OR REPLACE FUNCTION tc_subst(p_sql text, p_params jsonb) RETURNS text LANGUAGE plpgsql SET search_path = public, pg_temp AS
$$
DECLARE s text := p_sql; n int := coalesce(jsonb_array_length(p_params), 0); i int;
BEGIN
  FOR i IN REVERSE n..1 LOOP
    s := replace(s, '$' || i, chr(1) || i || chr(2));
  END LOOP;
  FOR i IN 1..n LOOP
    s := replace(s, chr(1) || i || chr(2), quote_nullable(replace(replace(p_params ->> (i - 1), chr(1), ''), chr(2), '')));
  END LOOP;
  RETURN s;
END
$$;

-- kind: 'rows' (SELECT), 'returning' (DML with RETURNING), 'count' (DML without RETURNING)
CREATE OR REPLACE FUNCTION tc_run_one(p_sql text, p_params jsonb, p_kind text) RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS
$$
DECLARE q text := tc_subst(p_sql, coalesce(p_params, '[]'::jsonb)); rws jsonb; n bigint;
BEGIN
  IF p_kind = 'rows' THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(tc_q)), ''[]''::jsonb) FROM (' || q || ') tc_q' INTO rws;
    RETURN jsonb_build_object('rows', rws, 'count', jsonb_array_length(rws));
  ELSIF p_kind = 'returning' THEN
    EXECUTE 'WITH tc_q AS (' || q || ') SELECT coalesce(jsonb_agg(to_jsonb(tc_q)), ''[]''::jsonb) FROM tc_q' INTO rws;
    RETURN jsonb_build_object('rows', rws, 'count', jsonb_array_length(rws));
  ELSE
    EXECUTE q;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN jsonb_build_object('rows', '[]'::jsonb, 'count', n);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION tc_query(p_sql text, p_params jsonb DEFAULT '[]'::jsonb, p_kind text DEFAULT 'rows') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE r jsonb; st text; msg text; det text; con text;
BEGIN
  r := tc_run_one(p_sql, p_params, p_kind);
  RETURN r || '{"ok": true}'::jsonb;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, con = CONSTRAINT_NAME;
  RETURN jsonb_build_object('ok', false, 'code', st, 'message', msg, 'detail', det, 'constraint', con);
END
$$;

-- One atomic unit. p_commit=false runs everything and rolls it back (a "dry run" that still returns every statement's result, so the
-- application can read its own uncommitted writes); p_commit=true commits. Used to emulate BEGIN ... COMMIT over stateless HTTP.
CREATE OR REPLACE FUNCTION tc_tx(p_stmts jsonb, p_commit boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE results jsonb := '[]'::jsonb; s jsonb; r jsonb; st text; msg text; det text; con text;
BEGIN
  BEGIN
    FOR s IN SELECT * FROM jsonb_array_elements(p_stmts) LOOP
      r := tc_run_one(s ->> 'sql', s -> 'params', s ->> 'kind');
      results := results || jsonb_build_array(r);
    END LOOP;
    IF NOT p_commit THEN RAISE EXCEPTION 'tc_dry_run' USING ERRCODE = 'TC001'; END IF;
  EXCEPTION WHEN SQLSTATE 'TC001' THEN
    NULL; -- rolled back on purpose; the collected results survive
  END;
  RETURN jsonb_build_object('ok', true, 'results', results);
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, con = CONSTRAINT_NAME;
  RETURN jsonb_build_object('ok', false, 'code', st, 'message', msg, 'detail', det, 'constraint', con);
END
$$;

-- schema changes (used to apply future migrations from the server)
CREATE OR REPLACE FUNCTION tc_exec(p_sql text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
$$
DECLARE st text; msg text; det text; con text;
BEGIN
  EXECUTE p_sql;
  RETURN '{"ok": true}'::jsonb;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, det = PG_EXCEPTION_DETAIL, con = CONSTRAINT_NAME;
  RETURN jsonb_build_object('ok', false, 'code', st, 'message', msg, 'detail', det, 'constraint', con);
END
$$;

-- lock down: nobody but the service role (the secret key) may call these
REVOKE ALL ON FUNCTION tc_ping(), tc_subst(text, jsonb), tc_run_one(text, jsonb, text), tc_query(text, jsonb, text), tc_tx(jsonb, boolean), tc_exec(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION tc_ping(), tc_subst(text, jsonb), tc_run_one(text, jsonb, text), tc_query(text, jsonb, text), tc_tx(jsonb, boolean), tc_exec(text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION tc_ping(), tc_subst(text, jsonb), tc_run_one(text, jsonb, text), tc_query(text, jsonb, text), tc_tx(jsonb, boolean), tc_exec(text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION tc_ping(), tc_subst(text, jsonb), tc_run_one(text, jsonb, text), tc_query(text, jsonb, text), tc_tx(jsonb, boolean), tc_exec(text) TO service_role;
  END IF;
END
$$;
NOTIFY pgrst, 'reload schema';
