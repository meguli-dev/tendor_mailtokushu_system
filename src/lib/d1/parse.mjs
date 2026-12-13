// PostgREST の select 文字列と or/and のフィルタ文字列を木にする

// "id, name, companies(name, status), owner:contacts!inner(id)" → 項目の配列
export function parseSelect(src) {
  const s = (src ?? '*').replace(/\s+/g, ' ').trim() || '*';
  let i = 0;
  function list(end) {
    const items = [];
    let buf = '';
    while (i < s.length) {
      const ch = s[i];
      if (ch === '(') {
        i++;
        const children = list(')');
        items.push(embedItem(buf.trim(), children));
        buf = '';
        // 閉じ括弧のあとのカンマまで飛ばす
        while (i < s.length && s[i] === ' ') i++;
        if (s[i] === ',') i++;
        continue;
      }
      if (ch === ')' && end === ')') {
        i++;
        if (buf.trim()) items.push(colItem(buf.trim()));
        return items;
      }
      if (ch === ',') {
        i++;
        if (buf.trim()) items.push(colItem(buf.trim()));
        buf = '';
        continue;
      }
      if (ch === '"') {
        const j = s.indexOf('"', i + 1);
        buf += s.slice(i + 1, j);
        i = j + 1;
        continue;
      }
      buf += ch;
      i++;
    }
    if (buf.trim()) items.push(colItem(buf.trim()));
    return items;
  }
  return list(null);
}

function colItem(raw) {
  if (raw === '*') return { type: 'star' };
  let alias = null;
  let expr = raw;
  const m = raw.match(/^([\w]+)\s*:\s*(.+)$/);
  if (m && !raw.startsWith(`${m[1]}::`)) {
    alias = m[1];
    expr = m[2];
  }
  // 型変換 col::text は外す（値の変換はしない）
  let cast = null;
  const c = expr.match(/^(.*?)::(\w+)$/);
  if (c) {
    expr = c[1];
    cast = c[2];
  }
  // 集計 count() など（使われていないので列として扱わない）
  const path = parseJsonPath(expr);
  return { type: 'col', alias: alias ?? path.last ?? path.col, col: path.col, path: path.path, asText: path.asText, cast };
}

function embedItem(head, children) {
  let alias = null;
  let rest = head;
  const m = head.match(/^([\w]+)\s*:\s*(.+)$/);
  if (m) {
    alias = m[1];
    rest = m[2];
  }
  let inner = false;
  let left = false;
  let hint = null;
  const parts = rest.split('!');
  const rel = parts[0].trim();
  for (const p of parts.slice(1)) {
    const v = p.trim();
    if (v === 'inner') inner = true;
    else if (v === 'left') left = true;
    else hint = v;
  }
  return { type: 'embed', alias: alias ?? rel, rel, inner, left, hint, children };
}

// "custom_fields->a->>b" → { col: 'custom_fields', path: ['a','b'], asText: true, last: 'b' }
export function parseJsonPath(expr) {
  const parts = expr.split(/(->>|->)/);
  const col = parts[0].trim();
  if (parts.length === 1) return { col, path: [], asText: false, last: null };
  const path = [];
  let asText = false;
  for (let k = 1; k < parts.length; k += 2) {
    const seg = parts[k + 1].trim().replace(/^'|'$/g, '');
    // JSON のキーは英数字・_・- だけ（SQL に埋め込むため）
    if (!/^[A-Za-z0-9_\-]+$/.test(seg)) throw new Error(`使えない JSON のキー: ${seg}`);
    path.push(seg);
    asText = parts[k] === '->>';
  }
  return { col, path, asText, last: path[path.length - 1] };
}

// or/and のフィルタ文字列 "a.eq.1,and(b.gt.2,c.is.null),d.in.(x,y)" → 条件の木
export function parseLogic(src) {
  let i = 0;
  const s = src;
  function readUntilTopComma(stopAtClose) {
    let depth = 0;
    let buf = '';
    let inQuote = false;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '"') {
        inQuote = !inQuote;
        buf += ch;
        i++;
        continue;
      }
      if (!inQuote) {
        if (ch === '(' || ch === '{') depth++;
        if (ch === ')' || ch === '}') {
          if (depth === 0 && stopAtClose) break;
          depth--;
        }
        if (ch === ',' && depth === 0) break;
      }
      buf += ch;
      i++;
    }
    return buf;
  }
  function parseList(stopAtClose) {
    const items = [];
    while (i < s.length) {
      if (s[i] === ',') {
        i++;
        continue;
      }
      if (s[i] === ')' && stopAtClose) {
        i++;
        return items;
      }
      const m = s.slice(i).match(/^(not\.)?(and|or)\(/);
      if (m) {
        i += m[0].length;
        const children = parseList(true);
        items.push({ type: m[2], not: !!m[1], children });
        continue;
      }
      const tok = readUntilTopComma(stopAtClose);
      items.push(parseCond(tok.trim()));
    }
    return items;
  }
  return parseList(false);
}

// "col.op.value" / "col.not.op.value"
export function parseCond(tok) {
  // 列名に -> を含むことがあるので、最初の ".演算子." を探す
  const m = tok.match(/^(.+?)\.(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs|cd|ov|fts|plfts|phfts|wfts|match|imatch)\.([\s\S]*)$/);
  if (!m) throw new Error(`フィルタを読めない: ${tok}`);
  let value = m[4];
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  return { type: 'cond', col: m[1], not: !!m[2], op: m[3], value, raw: true };
}

// "(a,b,\"c,d\")" → ['a','b','c,d']
export function parseList(v) {
  const inner = v.trim().replace(/^\(|\)$/g, '');
  if (!inner) return [];
  const out = [];
  let buf = '';
  let q = false;
  for (const ch of inner) {
    if (ch === '"') {
      q = !q;
      continue;
    }
    if (ch === ',' && !q) {
      out.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  out.push(buf);
  return out.map((x) => x.trim());
}

// "{a,b}" → ['a','b']
export function parsePgArray(v) {
  if (Array.isArray(v)) return v;
  const inner = String(v).trim().replace(/^\{|\}$/g, '');
  if (!inner) return [];
  return parseList(`(${inner})`);
}
