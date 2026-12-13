// supabase-js（postgrest-js）と同じ書き方でクエリを組み立て、spec にして transport に渡す
// transport(spec) => Promise<{ data, error, count, status, statusText }>
//   - Worker の中：createExecutor({ runner: d1Runner(env.DB), meta }).execute
//   - それ以外（ブラウザ・Hetzner）：httpTransport(url, headers)

class Builder {
  constructor(transport, spec) {
    this._t = transport;
    this._s = { filters: [], ors: [], orders: [], limits: [], ...spec };
    this._throw = false;
  }
  _f(col, op, value, not = false) {
    this._s.filters.push({ type: 'cond', col, op, value, not });
    return this;
  }
  // ---- 操作 ----
  select(columns = '*', opts = {}) {
    if (this._s.action && this._s.action !== 'select') {
      this._s.returning = true;
      this._s.columns = columns;
    } else {
      this._s.action = 'select';
      this._s.columns = columns;
    }
    if (opts.count) this._s.count = opts.count;
    if (opts.head) this._s.head = true;
    return this;
  }
  insert(values, opts = {}) {
    this._s.action = 'insert';
    this._s.values = values;
    if (opts.count) this._s.count = opts.count;
    return this;
  }
  upsert(values, opts = {}) {
    this._s.action = 'upsert';
    this._s.values = values;
    this._s.onConflict = opts.onConflict;
    this._s.ignoreDuplicates = !!opts.ignoreDuplicates;
    if (opts.count) this._s.count = opts.count;
    return this;
  }
  update(values, opts = {}) {
    this._s.action = 'update';
    this._s.values = values;
    if (opts.count) this._s.count = opts.count;
    return this;
  }
  delete(opts = {}) {
    this._s.action = 'delete';
    if (opts.count) this._s.count = opts.count;
    return this;
  }
  // ---- フィルタ ----
  eq(c, v) { return this._f(c, 'eq', v); }
  neq(c, v) { return this._f(c, 'neq', v); }
  gt(c, v) { return this._f(c, 'gt', v); }
  gte(c, v) { return this._f(c, 'gte', v); }
  lt(c, v) { return this._f(c, 'lt', v); }
  lte(c, v) { return this._f(c, 'lte', v); }
  like(c, v) { return this._f(c, 'like', v); }
  ilike(c, v) { return this._f(c, 'ilike', v); }
  likeAnyOf(c, vs) { return this.or(vs.map((v) => `${c}.like.${v}`).join(',')); }
  ilikeAnyOf(c, vs) { return this.or(vs.map((v) => `${c}.ilike.${v}`).join(',')); }
  is(c, v) { return this._f(c, 'is', v); }
  in(c, vs) { return this._f(c, 'in', vs); }
  contains(c, v) { return this._f(c, 'cs', v); }
  containedBy(c, v) { return this._f(c, 'cd', v); }
  overlaps(c, v) { return this._f(c, 'ov', v); }
  textSearch(c, q) { return this._f(c, 'fts', q); }
  match(obj) {
    for (const [k, v] of Object.entries(obj)) this._f(k, 'eq', v);
    return this;
  }
  not(c, op, v) {
    const val = op === 'in' && typeof v === 'string' ? v : v;
    return this._f(c, op === 'contains' ? 'cs' : op, val, true);
  }
  or(filters, opts = {}) {
    this._s.ors.push({ filters, foreignTable: opts.foreignTable ?? opts.referencedTable ?? null });
    return this;
  }
  filter(c, op, v) {
    if (op.startsWith('not.')) return this._f(c, op.slice(4), v, true);
    return this._f(c, op, v);
  }
  // ---- 並び・件数 ----
  order(column, opts = {}) {
    this._s.orders.push({ column, ascending: opts.ascending !== false, nullsFirst: opts.nullsFirst, foreignTable: opts.foreignTable ?? opts.referencedTable ?? null });
    return this;
  }
  limit(n, opts = {}) {
    const ft = opts.foreignTable ?? opts.referencedTable;
    if (ft) this._s.limits.push({ foreignTable: ft, limit: n });
    else this._s.limit = n;
    return this;
  }
  range(from, to, opts = {}) {
    const ft = opts.foreignTable ?? opts.referencedTable;
    if (ft) this._s.limits.push({ foreignTable: ft, limit: to - from + 1, offset: from });
    else {
      this._s.offset = from;
      this._s.limit = to - from + 1;
    }
    return this;
  }
  single() {
    this._s.single = true;
    return this;
  }
  maybeSingle() {
    this._s.maybeSingle = true;
    return this;
  }
  // 使われても何もしないもの
  returns() { return this; }
  overrideTypes() { return this; }
  abortSignal() { return this; }
  csv() { throw new Error('csv() は未対応'); }
  explain() { throw new Error('explain() は未対応'); }
  throwOnError() {
    this._throw = true;
    return this;
  }
  then(onFulfilled, onRejected) {
    const spec = { ...this._s, action: this._s.action ?? 'select' };
    return this._t(spec)
      .then((res) => {
        if (this._throw && res.error) {
          const e = new Error(res.error.message);
          Object.assign(e, res.error);
          throw e;
        }
        return res;
      })
      .then(onFulfilled, onRejected);
  }
  catch(onRejected) {
    return this.then(undefined, onRejected);
  }
  finally(f) {
    return this.then(
      (v) => { f?.(); return v; },
      (e) => { f?.(); throw e; },
    );
  }
}

/**
 * @param {(spec: any) => Promise<any>} transport
 * @param {{ schema?: string | null, auth?: any }} [opts]
 * @returns {any}
 */
export function createPgrstClient(transport, { schema = null, auth = null } = {}) {
  const client = {
    from(table) {
      // "hitobiz.members" の書き方にも対応
      const m = String(table).match(/^(\w+)\.(\w+)$/);
      return new Builder(transport, m ? { schema: m[1], table: m[2] } : { schema, table });
    },
    schema(name) {
      return createPgrstClient(transport, { schema: name, auth });
    },
    rpc(fn, args = {}) {
      return new Builder(transport, { action: 'rpc', fn, args, schema });
    },
    channel() {
      throw new Error('realtime は未対応');
    },
    auth,
  };
  return client;
}

// HTTP で Worker の /api/_db に spec を送る（ブラウザ・Hetzner から使う）
export function httpTransport(url, getHeaders = () => ({})) {
  return async (spec) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await getHeaders()) },
        body: JSON.stringify(spec),
        credentials: 'include',
      });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        return { data: null, error: { message: `DB API ${res.status}: ${text.slice(0, 300)}`, code: String(res.status), details: null, hint: null }, count: null, status: res.status, statusText: res.statusText };
      }
    } catch (e) {
      return { data: null, error: { message: String(e?.message ?? e), code: 'FETCH', details: null, hint: null }, count: null, status: 0, statusText: 'Network Error' };
    }
  };
}

// D1 のバインディングを runner にする
export function d1Runner(d1) {
  return {
    async all(sql, params) {
      const r = await d1.prepare(sql).bind(...params).all();
      return r.results ?? [];
    },
    async batch(statements) {
      const res = await d1.batch(statements.map((s) => d1.prepare(s.sql).bind(...s.params)));
      return res.map((r) => r.results ?? []);
    },
  };
}
