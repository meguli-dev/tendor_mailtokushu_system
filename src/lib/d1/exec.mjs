// PostgREST 互換のクエリ仕様（spec）を SQLite の SQL にして実行する
// runner: { all(sql, params) => Promise<rows[]> , batch?([{sql, params}]) => Promise<rows[][]> }
// meta: 03-make-schema.mjs が作る表の情報 { 表名: { cols: {列: {k, n, d}}, pk: [], fks: [{cols, ref, refCols}] } }
import { parseSelect, parseLogic, parseList, parsePgArray, parseJsonPath } from './parse.mjs';

export class PgrstError extends Error {
  constructor(message, code = 'PGRST000', details = null, hint = null, status = 400) {
    super(message);
    this.code = code;
    this.details = details;
    this.hint = hint;
    this.status = status;
  }
}

const qi = (s) => `"${String(s).replace(/"/g, '""')}"`;

function sqliteError(e) {
  const msg = String(e?.message ?? e);
  if (/UNIQUE constraint failed/i.test(msg)) return new PgrstError(`duplicate key value violates unique constraint (${msg})`, '23505', msg, null, 409);
  if (/FOREIGN KEY constraint failed/i.test(msg)) return new PgrstError(`violates foreign key constraint (${msg})`, '23503', msg, null, 409);
  if (/NOT NULL constraint failed/i.test(msg)) return new PgrstError(`null value violates not-null constraint (${msg})`, '23502', msg, null, 400);
  if (/CHECK constraint failed/i.test(msg)) return new PgrstError(`violates check constraint (${msg})`, '23514', msg, null, 400);
  if (/no such column/i.test(msg)) return new PgrstError(msg, '42703', msg, null, 400);
  if (/no such table/i.test(msg)) return new PgrstError(msg, '42P01', msg, null, 404);
  return new PgrstError(msg, 'XX000', msg, null, 500);
}

// rpc: { 関数名: async (args, ctx) => data }  ctx = { all(sql, params), batch(stmts), execute(spec), schema }
// afterWrite: { 表名: async (rows, ctx) => rows }  insert/upsert/update の RETURNING 行を受け、生成列の計算などをして返す
export function createExecutor({ runner, meta, tablePrefix = {}, rpc = {}, afterWrite = {} }) {
  const tableOf = (schema, name) => {
    const p = tablePrefix[schema ?? 'public'] ?? '';
    const t = `${p}${name}`;
    if (!meta[t]) throw new PgrstError(`relation "${schema ? `${schema}.` : ''}${name}" does not exist`, '42P01', null, null, 404);
    return t;
  };

  // ---- 値の変換 ----
  function toDb(table, col, v) {
    const k = meta[table]?.cols[col]?.k;
    if (v === undefined) return null;
    if (v === null) return null;
    switch (k) {
      case 'bool':
        if (typeof v === 'string') return v === 'true' || v === 't' ? 1 : v === 'false' || v === 'f' ? 0 : v;
        return v ? 1 : 0;
      case 'json':
        return JSON.stringify(v);
      case 'array':
        return JSON.stringify(Array.isArray(v) ? v : parsePgArray(v));
      case 'ts':
        if (v instanceof Date) return v.toISOString();
        if (typeof v === 'string' && v !== 'now()' && !Number.isNaN(Date.parse(v)) && /\d{4}-\d{2}-\d{2}[T ]\d/.test(v)) return new Date(v).toISOString();
        if (v === 'now()') return new Date().toISOString();
        return v;
      case 'date':
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        return v;
      case 'int':
      case 'num':
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
        return v;
      default:
        if (typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v);
        if (v instanceof Date) return v.toISOString();
        if (typeof v === 'boolean') return v ? 'true' : 'false';
        return v;
    }
  }
  // フィルタの値（文字列で来ることがある）
  function filterVal(table, col, v) {
    const k = meta[table]?.cols[col]?.k;
    if (k === 'bool') {
      if (v === true || v === 'true' || v === 't') return 1;
      if (v === false || v === 'false' || v === 'f') return 0;
    }
    if ((k === 'int' || k === 'num') && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    if (k === 'ts') return toDb(table, col, v);
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  }
  function fromDb(table, row) {
    const cols = meta[table].cols;
    const out = {};
    for (const [c, v] of Object.entries(row)) {
      const k = cols[c]?.k;
      if (v === null || v === undefined) out[c] = null;
      else if (k === 'bool') out[c] = v === 1 || v === true || v === '1';
      else if (k === 'json' || k === 'array') {
        try {
          out[c] = typeof v === 'string' ? JSON.parse(v) : v;
        } catch {
          out[c] = v;
        }
      } else out[c] = v;
    }
    return out;
  }

  // ---- 列・JSON パス ----
  function colExpr(table, alias, colSpec) {
    const { col, path, asText } = typeof colSpec === 'string' ? parseJsonPath(colSpec) : colSpec;
    if (!meta[table].cols[col]) throw new PgrstError(`column ${table}.${col} does not exist`, '42703');
    const base = `${alias}.${qi(col)}`;
    if (!path?.length) return base;
    const jp = '$' + path.map((p) => (/^\d+$/.test(p) ? `[${p}]` : `.${JSON.stringify(p)}`)).join('');
    return asText ? `json_extract(${base}, '${jp}')` : `json_extract(${base}, '${jp}')`;
  }

  // ---- 関係（埋め込み）を探す ----
  function findRel(from, rel, hint) {
    // 埋め込み名は表名（または hitobiz_ を付けない名前）。from→rel（多対一）か rel→from（一対多）
    const target = meta[rel] ? rel : Object.keys(meta).find((t) => t.endsWith(`_${rel}`) && meta[t].pg?.endsWith(`.${rel}`)) ?? rel;
    if (!meta[target]) {
      // 外部キーの列名で埋め込む書き方（owner:contact_id(...)）
      const fk = meta[from].fks.find((f) => f.cols.length === 1 && f.cols[0] === rel);
      if (fk) return { kind: 'one', table: fk.ref, localCols: fk.cols, remoteCols: fk.refCols };
      throw new PgrstError(`Could not find a relationship between '${from}' and '${rel}'`, 'PGRST200', null, null, 400);
    }
    const pick = (list) => {
      if (!hint) return list[0];
      return list.find((f) => f.cols.includes(hint) || f.name === hint) ?? list[0];
    };
    const outgoing = meta[from].fks.filter((f) => f.ref === target);
    const incoming = meta[target].fks.filter((f) => f.ref === from);
    if (hint) {
      const o = outgoing.find((f) => f.cols.includes(hint));
      if (o) return { kind: 'one', table: target, localCols: o.cols, remoteCols: o.refCols };
      const i = incoming.find((f) => f.cols.includes(hint));
      if (i) return { kind: 'many', table: target, localCols: i.refCols, remoteCols: i.cols };
    }
    if (outgoing.length) {
      const f = pick(outgoing);
      return { kind: 'one', table: target, localCols: f.cols, remoteCols: f.refCols };
    }
    if (incoming.length) {
      const f = pick(incoming);
      return { kind: 'many', table: target, localCols: f.refCols, remoteCols: f.cols };
    }
    throw new PgrstError(`Could not find a relationship between '${from}' and '${target}'`, 'PGRST200', null, null, 400);
  }

  // ---- 条件を SQL にする ----
  // conds: [{col, op, value, not, raw}] / {type:'or'|'and', children, not}
  function compileCond(table, alias, c, params, embedCtx) {
    if (c.type === 'or' || c.type === 'and') {
      const parts = c.children.map((x) => compileCond(table, alias, x, params, embedCtx)).filter(Boolean);
      if (!parts.length) return null;
      const s = `(${parts.join(c.type === 'or' ? ' OR ' : ' AND ')})`;
      return c.not ? `NOT ${s}` : s;
    }
    // 埋め込み先の列（companies.status）
    const dot = c.col.match(/^([\w]+)\.([\w\->>'"]+)$/);
    if (dot && !meta[table].cols[dot[1]] && embedCtx) {
      return compileEmbeddedCond(table, alias, dot[1], { ...c, col: dot[2] }, params, embedCtx);
    }
    const jp = parseJsonPath(c.col);
    const expr = colExpr(table, alias, jp);
    const col = jp.col;
    const isJsonPath = jp.path.length > 0;
    let { op, value } = c;
    const v = (x) => {
      params.push(isJsonPath ? x : filterVal(table, col, x));
      return '?';
    };
    let s;
    switch (op) {
      case 'eq': s = `${expr} = ${v(value)}`; break;
      case 'neq': s = `${expr} <> ${v(value)}`; break;
      case 'gt': s = `${expr} > ${v(value)}`; break;
      case 'gte': s = `${expr} >= ${v(value)}`; break;
      case 'lt': s = `${expr} < ${v(value)}`; break;
      case 'lte': s = `${expr} <= ${v(value)}`; break;
      case 'like': s = `${expr} LIKE ${v(String(value).replace(/\*/g, '%'))}`; break;
      case 'ilike': s = `lower(${expr}) LIKE lower(${v(String(value).replace(/\*/g, '%'))})`; break;
      case 'is': {
        const val = value === null || value === 'null' ? null : value;
        if (val === null) s = `${expr} IS NULL`;
        else if (val === true || val === 'true') s = `${expr} = 1`;
        else if (val === false || val === 'false') s = `${expr} = 0`;
        else s = `${expr} IS ${v(val)}`;
        break;
      }
      case 'in': {
        const list = Array.isArray(value) ? value : parseList(String(value));
        if (!list.length) s = '0 = 1';
        else if (list.length <= 20) s = `${expr} IN (${list.map((x) => v(x)).join(', ')})`;
        else {
          // D1 は1文の変数が100個まで。多いときは JSON 配列1つで渡す
          params.push(JSON.stringify(list.map((x) => (isJsonPath ? x : filterVal(table, col, x)))));
          s = `${expr} IN (SELECT value FROM json_each(?))`;
        }
        break;
      }
      case 'cs': case 'contains': {
        const k = meta[table].cols[col]?.k;
        if (k === 'json' && value && typeof value === 'object' && !Array.isArray(value)) {
          // jsonb @> {a:1}：キーごとに一致
          s = Object.entries(value).map(([key, val]) => {
            params.push(typeof val === 'object' ? JSON.stringify(val) : val);
            if (!/^[A-Za-z0-9_\-]+$/.test(key)) throw new PgrstError(`使えない JSON のキー: ${key}`);
            return typeof val === 'object' ? `json(json_extract(${expr}, '$.${key}')) = json(?)` : `json_extract(${expr}, '$.${key}') = ?`;
          }).join(' AND ') || '1 = 1';
        } else {
          const arr = Array.isArray(value) ? value : parsePgArray(value);
          params.push(JSON.stringify(arr));
          s = `NOT EXISTS (SELECT 1 FROM json_each(?) AS x WHERE x.value NOT IN (SELECT value FROM json_each(${expr})))`;
        }
        break;
      }
      case 'cd': case 'containedBy': {
        const arr = Array.isArray(value) ? value : parsePgArray(value);
        params.push(JSON.stringify(arr));
        s = `NOT EXISTS (SELECT 1 FROM json_each(${expr}) AS x WHERE x.value NOT IN (SELECT value FROM json_each(?)))`;
        break;
      }
      case 'ov': case 'overlaps': {
        const arr = Array.isArray(value) ? value : parsePgArray(value);
        params.push(JSON.stringify(arr));
        s = `EXISTS (SELECT 1 FROM json_each(${expr}) AS a JOIN json_each(?) AS b ON a.value = b.value)`;
        break;
      }
      case 'fts': case 'plfts': case 'phfts': case 'wfts': {
        const words = String(value).replace(/[&|!()':]/g, ' ').split(/\s+/).filter(Boolean);
        s = words.length ? words.map((w) => `${expr} LIKE ${v(`%${w}%`)}`).join(' AND ') : '1 = 1';
        break;
      }
      default:
        throw new PgrstError(`unsupported operator ${op}`, 'PGRST100');
    }
    return c.not ? `NOT (${s})` : s;
  }

  // 埋め込み先の列での条件（!inner なら親を絞る。そうでなければ埋め込みの中だけ絞る＝ここでは親を絞らない）
  function compileEmbeddedCond(table, alias, embedName, cond, params, embedCtx) {
    const node = embedCtx.find((e) => e.alias === embedName || e.rel === embedName);
    if (!node) throw new PgrstError(`'${embedName}' is not an embedded resource in this request`, 'PGRST108');
    node.filters = node.filters ?? [];
    node.filters.push(cond);
    if (!node.inner) return null;
    return null; // inner の絞り込みは buildWhere で EXISTS としてまとめる
  }

  function existsForInner(table, alias, node, params, depth) {
    const rel = findRel(table, node.rel, node.hint);
    const a2 = `t${depth}`;
    const join = rel.localCols.map((lc, i) => `${a2}.${qi(rel.remoteCols[i])} = ${alias}.${qi(lc)}`).join(' AND ');
    const conds = [join];
    for (const f of node.filters ?? []) {
      const s = compileCond(rel.table, a2, f, params, null);
      if (s) conds.push(s);
    }
    // 入れ子の !inner
    for (const child of node.children.filter((x) => x.type === 'embed' && x.inner)) {
      conds.push(existsForInner(rel.table, a2, child, params, depth + 1));
    }
    return `EXISTS (SELECT 1 FROM ${qi(rel.table)} AS ${a2} WHERE ${conds.join(' AND ')})`;
  }

  function buildWhere(table, alias, spec, params, embeds) {
    const parts = [];
    for (const f of spec.filters ?? []) {
      const s = compileCond(table, alias, f, params, embeds);
      if (s) parts.push(s);
    }
    for (const o of spec.ors ?? []) {
      if (o.foreignTable) {
        const node = embeds.find((e) => e.alias === o.foreignTable || e.rel === o.foreignTable);
        if (node) {
          node.ors = node.ors ?? [];
          node.ors.push(o);
        }
        continue;
      }
      const tree = { type: 'or', children: parseLogic(o.filters) };
      const s = compileCond(table, alias, tree, params, embeds);
      if (s) parts.push(s);
    }
    for (const e of embeds.filter((x) => x.inner || x.notNull)) {
      parts.push(existsForInner(table, alias, e, params, 1));
    }
    return parts.length ? `WHERE ${parts.join(' AND ')}` : '';
  }

  function orderSql(table, alias, orders) {
    if (!orders?.length) return '';
    return 'ORDER BY ' + orders.map((o) => {
      const e = colExpr(table, alias, o.column);
      const asc = o.ascending !== false;
      const nullsFirst = o.nullsFirst ?? !asc;
      return `(${e} IS NULL) ${nullsFirst ? 'DESC' : 'ASC'}, ${e} ${asc ? 'ASC' : 'DESC'}`;
    }).join(', ');
  }

  // 結果の行に、選んだ列と埋め込みを付けて返す
  async function shape(table, rows, items) {
    const hasStar = items.some((x) => x.type === 'star');
    const cols = items.filter((x) => x.type === 'col');
    const embeds = items.filter((x) => x.type === 'embed');
    const out = rows.map((r) => {
      const conv = fromDb(table, r);
      const o = {};
      if (hasStar) Object.assign(o, conv);
      for (const c of cols) {
        if (!(c.col in conv) && !meta[table].cols[c.col]) throw new PgrstError(`column ${table}.${c.col} does not exist`, '42703');
        let val = conv[c.col];
        if (c.path?.length) {
          for (const p of c.path) val = val == null ? null : typeof val === 'string' ? safeParse(val)?.[p] : val[p];
          if (c.asText && val != null && typeof val === 'object') val = JSON.stringify(val);
          else if (c.asText && val != null) val = String(val);
          val = val ?? null;
        }
        if (c.cast === 'text' && val != null && typeof val !== 'string') val = typeof val === 'object' ? JSON.stringify(val) : String(val);
        o[c.alias] = val;
      }
      return o;
    });
    for (const e of embeds) {
      const rel = findRel(table, e.rel, e.hint);
      const keys = [...new Set(rows.map((r) => rel.localCols.map((c) => r[c]).join('\u0001')).filter((k) => !k.split('\u0001').some((x) => x === '' || x === 'null')))];
      const valid = rows.filter((r) => rel.localCols.every((c) => r[c] !== null && r[c] !== undefined));
      let child = [];
      if (valid.length) {
        const params = [];
        const conds = [];
        if (rel.localCols.length === 1) {
          const vals = [...new Set(valid.map((r) => r[rel.localCols[0]]))];
          // 件数が多いときは分けて取る
          // D1 は1文の変数が100個まで。キーは JSON 配列1つで渡す（500件ずつ）
          for (let i = 0; i < vals.length; i += 500) {
            const slice = vals.slice(i, i + 500);
            const p2 = [JSON.stringify(slice)];
            const c2 = [`t.${qi(rel.remoteCols[0])} IN (SELECT value FROM json_each(?))`];
            const childEmbeds = e.children.filter((x) => x.type === 'embed');
            for (const f of e.filters ?? []) {
              const s = compileCond(rel.table, 't', f, p2, childEmbeds);
              if (s) c2.push(s);
            }
            for (const o of e.ors ?? []) {
              const s = compileCond(rel.table, 't', { type: 'or', children: parseLogic(o.filters) }, p2, childEmbeds);
              if (s) c2.push(s);
            }
            for (const ce of childEmbeds.filter((x) => x.inner)) c2.push(existsForInner(rel.table, 't', ce, p2, 1));
            const ord = orderSql(rel.table, 't', e.orders);
            const sql = `SELECT t.* FROM ${qi(rel.table)} AS t WHERE ${c2.join(' AND ')} ${ord}`;
            child.push(...(await runner.all(sql, p2)));
          }
        } else {
          throw new PgrstError('複数列の外部キーでの埋め込みは未対応', 'PGRST000');
        }
        void params;
        void conds;
        void keys;
      }
      // 埋め込み先に必要な列（結合キー）を残して整形
      const needed = new Set(rel.remoteCols);
      // 件数だけの埋め込み（例: dp_sheet_lines(count)）は [{ count: n }] を返す（PostgREST と同じ形）
      const isCount = e.children.length === 1 && e.children[0].type === 'col' && e.children[0].col === 'count' && !meta[rel.table].cols.count;
      const shaped = await shape(rel.table, child, isCount ? [{ type: 'star' }] : e.children.length ? e.children : [{ type: 'star' }]);
      const byKey = new Map();
      child.forEach((c, i) => {
        const k = rel.remoteCols.map((col) => c[col]).join('\u0001');
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push(shaped[i]);
      });
      void needed;
      rows.forEach((r, i) => {
        const k = rel.localCols.map((col) => r[col]).join('\u0001');
        let list = byKey.get(k) ?? [];
        if (isCount) {
          out[i][e.alias] = [{ count: list.length }];
        } else if (rel.kind === 'one') {
          out[i][e.alias] = list[0] ?? null;
        } else {
          if (e.offset) list = list.slice(e.offset);
          if (e.limit != null) list = list.slice(0, e.limit);
          out[i][e.alias] = list;
        }
      });
    }
    return out;
  }

  // 埋め込みの指定（order/limit の foreignTable）を木に配る
  function attachEmbedOptions(items, spec) {
    const embeds = items.filter((x) => x.type === 'embed');
    for (const o of spec.orders ?? []) {
      if (!o.foreignTable) continue;
      const path = o.foreignTable.split('.');
      let node = { children: items };
      for (const p of path) node = node?.children?.find((x) => x.type === 'embed' && (x.alias === p || x.rel === p));
      if (node) (node.orders = node.orders ?? []).push(o);
    }
    for (const l of spec.limits ?? []) {
      const node = embeds.find((x) => x.alias === l.foreignTable || x.rel === l.foreignTable);
      if (node) {
        node.limit = l.limit;
        node.offset = l.offset;
      }
    }
    return embeds;
  }

  async function select(spec) {
    const table = tableOf(spec.schema, spec.table);
    const items = parseSelect(spec.columns ?? '*');
    const embeds = attachEmbedOptions(items, spec);
    const params = [];
    const where = buildWhere(table, 't', spec, params, embeds);
    let count = null;
    if (spec.count) {
      const r = await runner.all(`SELECT count(*) AS n FROM ${qi(table)} AS t ${where}`, params);
      count = r[0]?.n ?? 0;
    }
    if (spec.head) return { data: null, count };
    const ord = orderSql(table, 't', (spec.orders ?? []).filter((o) => !o.foreignTable));
    let lim = '';
    if (spec.limit != null || spec.offset != null) {
      const int = (x, d) => { const n = x == null ? d : Number(x); if (!Number.isInteger(n) || n < -1) throw new PgrstError(`limit/offset が整数でない: ${x}`); return n; };
      lim = `LIMIT ${int(spec.limit, -1)} OFFSET ${int(spec.offset, 0)}`;
    }
    if (spec.single || spec.maybeSingle) lim = lim || 'LIMIT 2';
    const rows = await runner.all(`SELECT t.* FROM ${qi(table)} AS t ${where} ${ord} ${lim}`, params);
    const data = await shape(table, rows, items);
    return { data, count };
  }

  function returningProjection(spec) {
    return spec.returning ? parseSelect(spec.columns ?? '*') : null;
  }

  async function insert(spec) {
    const table = tableOf(spec.schema, spec.table);
    const rows = Array.isArray(spec.values) ? spec.values : [spec.values];
    if (!rows.length) return { data: [], count: 0 };
    const results = [];
    const statements = [];
    for (const r of rows) {
      const cols = Object.keys(r).filter((c) => r[c] !== undefined);
      for (const c of cols) if (!meta[table].cols[c]) throw new PgrstError(`Could not find the '${c}' column of '${spec.table}' in the schema cache`, 'PGRST204');
      const params = cols.map((c) => toDb(table, c, r[c]));
      let sql;
      if (!cols.length) sql = `INSERT INTO ${qi(table)} DEFAULT VALUES`;
      else sql = `INSERT INTO ${qi(table)} (${cols.map(qi).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
      if (spec.upsert) {
        const target = (spec.onConflict ? String(spec.onConflict).split(',').map((s) => s.trim()) : meta[table].pk);
        if (spec.ignoreDuplicates) sql += ` ON CONFLICT (${target.map(qi).join(', ')}) DO NOTHING`;
        else {
          const upd = cols.filter((c) => !target.includes(c));
          sql += upd.length
            ? ` ON CONFLICT (${target.map(qi).join(', ')}) DO UPDATE SET ${upd.map((c) => `${qi(c)} = excluded.${qi(c)}`).join(', ')}`
            : ` ON CONFLICT (${target.map(qi).join(', ')}) DO NOTHING`;
        }
      }
      sql += ' RETURNING *';
      statements.push({ sql, params });
    }
    const out = runner.batch ? await runner.batch(statements) : await Promise.all(statements.map((s) => runner.all(s.sql, s.params)));
    for (const r of out) results.push(...r);
    if (afterWrite[table] && results.length) results.splice(0, results.length, ...(await afterWrite[table](results, ctx)));
    const items = returningProjection(spec);
    return { data: items ? await shape(table, results, items) : null, count: spec.count ? results.length : null };
  }

  async function update(spec) {
    const table = tableOf(spec.schema, spec.table);
    const vals = { ...(spec.values ?? {}) };
    // Postgres の set_updated_at（BEFORE UPDATE）と同じく、更新日時を今にする
    if (meta[table].touch && Object.keys(vals).length) vals[meta[table].touch] = new Date().toISOString();
    const cols = Object.keys(vals).filter((c) => vals[c] !== undefined);
    for (const c of cols) if (!meta[table].cols[c]) throw new PgrstError(`Could not find the '${c}' column of '${spec.table}' in the schema cache`, 'PGRST204');
    if (!cols.length) return { data: spec.returning ? [] : null, count: 0 };
    const params = cols.map((c) => toDb(table, c, vals[c]));
    const items = parseSelect(spec.columns ?? '*');
    const embeds = items.filter((x) => x.type === 'embed');
    const wparams = [];
    const where = buildWhere(table, 't', spec, wparams, embeds).replace(/\bt\./g, `${qi(table)}.`);
    // UPDATE では別名が使えないので表名で書き直す
    const sql = `UPDATE ${qi(table)} SET ${cols.map((c) => `${qi(c)} = ?`).join(', ')} ${where.replace(/AS t\b/g, '')} RETURNING *`;
    let rows = await runner.all(sql, [...params, ...wparams]);
    if (afterWrite[table] && rows.length) rows = await afterWrite[table](rows, ctx);
    return { data: spec.returning ? await shape(table, rows, items) : null, count: spec.count ? rows.length : null };
  }

  async function del(spec) {
    const table = tableOf(spec.schema, spec.table);
    const items = parseSelect(spec.columns ?? '*');
    const wparams = [];
    const where = buildWhere(table, 't', spec, wparams, []).replace(/\bt\./g, `${qi(table)}.`);
    const rows = await runner.all(`DELETE FROM ${qi(table)} ${where} RETURNING *`, wparams);
    return { data: spec.returning ? await shape(table, rows, items) : null, count: spec.count ? rows.length : null };
  }

  // spec を実行して supabase-js と同じ形 { data, error, count, status, statusText } を返す
  async function execute(spec) {
    try {
      let r;
      if (spec.action === 'select') r = await select(spec);
      else if (spec.action === 'insert' || spec.action === 'upsert') r = await insert({ ...spec, upsert: spec.action === 'upsert' });
      else if (spec.action === 'update') r = await update(spec);
      else if (spec.action === 'delete') r = await del(spec);
      else if (spec.action === 'rpc') {
        const fn = rpc[spec.fn];
        if (!fn) throw new PgrstError(`Could not find the function ${spec.fn} in the schema cache（D1 版に未移植）`, 'PGRST202', null, null, 404);
        r = { data: (await fn(spec.args ?? {}, { ...ctx, schema: spec.schema })) ?? null, count: null };
        let data = r.data;
        if ((spec.single || spec.maybeSingle) && Array.isArray(data)) data = data[0] ?? null;
        return { data, error: null, count: null, status: 200, statusText: 'OK' };
      }
      else throw new PgrstError(`unknown action ${spec.action}`);
      let data = r.data;
      if (spec.single || spec.maybeSingle) {
        const list = Array.isArray(data) ? data : data == null ? [] : [data];
        if (list.length > 1) {
          return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116', details: `The result contains ${list.length} rows`, hint: null }, count: r.count, status: 406, statusText: 'Not Acceptable' };
        }
        if (list.length === 0) {
          if (spec.maybeSingle) return { data: null, error: null, count: r.count, status: 200, statusText: 'OK' };
          return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116', details: 'The result contains 0 rows', hint: null }, count: r.count, status: 406, statusText: 'Not Acceptable' };
        }
        data = list[0];
      }
      const status = spec.action === 'insert' || spec.action === 'upsert' ? 201 : spec.action === 'select' ? 200 : spec.returning ? 200 : 204;
      return { data: spec.action === 'select' || spec.returning ? data : null, error: null, count: r.count ?? null, status, statusText: 'OK' };
    } catch (e) {
      const err = e instanceof PgrstError ? e : sqliteError(e);
      return { data: null, error: { message: err.message, code: err.code, details: err.details, hint: err.hint }, count: null, status: err.status ?? 400, statusText: 'Error' };
    }
  }

  const ctx = {
    all: (sql, params = []) => runner.all(sql, params),
    batch: (stmts) => (runner.batch ? runner.batch(stmts) : Promise.all(stmts.map((x) => runner.all(x.sql, x.params ?? [])))),
    execute: (spec) => execute(spec),
  };
  return { execute };
}

function safeParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
