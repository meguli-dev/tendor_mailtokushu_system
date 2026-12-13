// 容器ナビ・メルマガ（ポータル）が呼ぶ Postgres 関数を JS に移したもの（Cloudflare D1 / SQLite 用）
//   rpc[名前] = async (args, ctx) => data      … supabase.rpc(名前, args) の data と同じ形を返す
//   afterWrite[表名] = async (rows, ctx) => rows … 生成列（name_key / search_text / search_key）を計算して書き戻す
// 依存なし・node: 不使用（Worker でそのまま動く）。
// 元の定義: sc/out/catalog.json の functions[].def（public.youkinavi_* / public.mm_* / youkinavi.norm_key ほか）

// =====================================================================
// 小数（Postgres numeric の代わり）: BigInt の整数部 i と小数桁数 s で持つ。値 = i / 10^s
//   - 桁数（scale）を保つので format('%s', x) の表示（15.00 / 39.0 など）が Postgres と同じになる
//   - round は Postgres と同じ「0 から遠い方へ四捨五入」
// =====================================================================
class Dec {
  constructor(i, s) {
    this.i = i;
    this.s = s;
  }
  static from(x) {
    if (x instanceof Dec) return x;
    if (x === null || x === undefined) return null;
    if (typeof x === 'bigint') return new Dec(x, 0);
    if (typeof x === 'boolean') return new Dec(x ? 1n : 0n, 0);
    let str = typeof x === 'number' ? numToPlain(x) : String(x).trim();
    const m = str.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
    if (!m || (m[2] === '' && (m[3] ?? '') === '')) throw new RpcError(`invalid input syntax for type numeric: "${str}"`, '22P02');
    let digits = (m[2] || '0') + (m[3] ?? '');
    let scale = (m[3] ?? '').length - Number(m[4] ?? 0);
    if (scale < 0) {
      digits += '0'.repeat(-scale);
      scale = 0;
    }
    const i = BigInt(digits) * (m[1] === '-' ? -1n : 1n);
    return new Dec(i, scale);
  }
  static pow10(n) {
    return 10n ** BigInt(n);
  }
  rescale(s) {
    if (s === this.s) return this;
    if (s > this.s) return new Dec(this.i * Dec.pow10(s - this.s), s);
    return this.round(s);
  }
  add(b) {
    b = Dec.from(b);
    const s = Math.max(this.s, b.s);
    return new Dec(this.rescale(s).i + b.rescale(s).i, s);
  }
  sub(b) {
    b = Dec.from(b);
    const s = Math.max(this.s, b.s);
    return new Dec(this.rescale(s).i - b.rescale(s).i, s);
  }
  mul(b) {
    b = Dec.from(b);
    return new Dec(this.i * b.i, this.s + b.s);
  }
  abs() {
    return new Dec(this.i < 0n ? -this.i : this.i, this.s);
  }
  cmp(b) {
    b = Dec.from(b);
    const s = Math.max(this.s, b.s);
    const x = this.rescale(s).i;
    const y = b.rescale(s).i;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  // round(x, d)：結果の桁数は d（Postgres と同じ）
  round(d = 0) {
    if (d >= this.s) return new Dec(this.i * Dec.pow10(d - this.s), d);
    return new Dec(divRoundHalfAway(this.i, Dec.pow10(this.s - d)), d);
  }
  // (this / b) を小数 d 桁に四捨五入（割り算の途中丸めをせず厳密に計算する）
  divRound(b, d) {
    b = Dec.from(b);
    if (b.i === 0n) throw new RpcError('division by zero', '22012');
    // this/b = (this.i * 10^b.s) / (b.i * 10^this.s)。小数 d 桁にするため 10^d を掛ける
    let num = this.i * Dec.pow10(b.s + d);
    let den = b.i * Dec.pow10(this.s);
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    return new Dec(divRoundHalfAway(num, den), d);
  }
  toString() {
    const neg = this.i < 0n;
    let t = (neg ? -this.i : this.i).toString();
    if (this.s > 0) {
      t = t.padStart(this.s + 1, '0');
      t = `${t.slice(0, -this.s)}.${t.slice(-this.s)}`;
    }
    return (neg ? '-' : '') + t;
  }
  toNumber() {
    return Number(this.toString());
  }
}
function divRoundHalfAway(num, den) {
  // den > 0 前提
  const neg = num < 0n;
  const a = neg ? -num : num;
  let q = a / den;
  if ((a % den) * 2n >= den) q += 1n;
  return neg ? -q : q;
}
// JS の数値を指数表記なしの文字列に（SQLite の REAL はこの形で元の小数に戻る）
function numToPlain(n) {
  if (!Number.isFinite(n)) throw new RpcError(`invalid numeric value: ${n}`, '22P02');
  const s = String(n);
  if (!/e/i.test(s)) return s;
  return Dec.from(s).toString();
}
const D = (x) => (x === null || x === undefined ? null : Dec.from(x));
// jsonb に入れる数値（JSON の数値 → supabase-js で JS の number になる）
const N = (x) => (x === null || x === undefined ? null : Dec.from(x).toNumber());
// format('%s', x)：NULL は空文字
const S = (x) => (x === null || x === undefined ? '' : x instanceof Dec ? x.toString() : typeof x === 'number' ? Dec.from(x).toString() : String(x));

export class RpcError extends Error {
  constructor(message, code = 'P0001') {
    super(message);
    this.code = code;
  }
}

// =====================================================================
// youkinavi.norm_key（plpgsql）の移植
// =====================================================================
const KANA_COMBO = [
  ['ｶﾞ', 'ガ'], ['ｷﾞ', 'ギ'], ['ｸﾞ', 'グ'], ['ｹﾞ', 'ゲ'], ['ｺﾞ', 'ゴ'], ['ｻﾞ', 'ザ'], ['ｼﾞ', 'ジ'], ['ｽﾞ', 'ズ'], ['ｾﾞ', 'ゼ'],
  ['ｿﾞ', 'ゾ'], ['ﾀﾞ', 'ダ'], ['ﾁﾞ', 'ヂ'], ['ﾂﾞ', 'ヅ'], ['ﾃﾞ', 'デ'], ['ﾄﾞ', 'ド'], ['ﾊﾞ', 'バ'], ['ﾋﾞ', 'ビ'], ['ﾌﾞ', 'ブ'],
  ['ﾍﾞ', 'ベ'], ['ﾎﾞ', 'ボ'], ['ﾊﾟ', 'パ'], ['ﾋﾟ', 'ピ'], ['ﾌﾟ', 'プ'], ['ﾍﾟ', 'ペ'], ['ﾎﾟ', 'ポ'], ['ｳﾞ', 'ヴ'],
];
const KANA_FROM = [...'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜｦﾝｧｨｩｪｫｬｭｮｯ｡｢｣､･'];
const KANA_TO = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンァィゥェォャュョッ。「」、・'];
const KANA_MAP = new Map(KANA_FROM.map((c, i) => [c, KANA_TO[i]]));
// [[:space:]]（DB は ICU ロケール → u_isspace = Z 区分 + TAB〜CR + U+001C〜001F + U+0085）と全角空白
const SPACE_RE = /[\t-\r\x1c-\x1f\x85\p{Zs}\p{Zl}\p{Zp}　]/gu;
// ハイフン類・長音: - ‐ ‑ – — − ｰ ー
const HYPHEN_RE = /[-‐‑–—−ｰー]/g;

export function normKey(input) {
  let s = input ?? '';
  for (const [a, b] of KANA_COMBO) s = s.split(a).join(b);
  let out = '';
  for (const ch of s) {
    const t = KANA_MAP.get(ch) ?? ch;
    const cp = t.codePointAt(0);
    out += cp >= 0xff01 && cp <= 0xff5e ? String.fromCodePoint(cp - 0xfee0) : t;
  }
  out = out.replace(SPACE_RE, '').replace(HYPHEN_RE, '');
  return out.toUpperCase(); // ICU の upper（完全な大文字化。ß→SS など）と同じ
}

// =====================================================================
// pg_trgm（1.6）の similarity() と % 演算子（閾値 0.3）
//   - 語 = iswalnum な文字の連続（日本語も語の文字）。語ごとに小文字化して "  語 " で囲む
//   - 3文字組。UTF-8 で 3バイトを超える組は Postgres と同じく CRC32（legacy）の下位3バイトに縮める
//   - similarity = 共通 / (A + B - 共通) を float4 で
// =====================================================================
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
const utf8 = new TextEncoder();
function trgmKey(chars) {
  const bytes = utf8.encode(chars.join(''));
  if (bytes.length === 3) return (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
  let crc = 0xffffffff;
  for (const b of bytes) crc = (CRC_TABLE[((crc >>> 24) ^ b) & 0xff] ^ (crc << 8)) >>> 0;
  crc = (crc ^ 0xffffffff) >>> 0;
  // CPTRGM は crc のメモリ先頭3バイト（リトルエンディアン＝下位から）を取る
  return ((crc & 0xff) << 16) | (((crc >>> 8) & 0xff) << 8) | ((crc >>> 16) & 0xff);
}
// glibc（en_US.UTF-8）の iswalnum の近似
const WORD_RE = /[\p{L}\p{Nd}\p{Nl}]/u;
// glibc の towlower 相当（1文字→1文字。複数文字になる特殊な変換は先頭だけ）
function lowerChar(c) {
  const l = c.toLowerCase();
  return [...l].length === 1 ? l : String.fromCodePoint(l.codePointAt(0));
}
const trgmCache = new Map();
export function trigrams(str) {
  if (str == null) return new Set();
  const hit = trgmCache.get(str);
  if (hit) return hit;
  const set = new Set();
  const chars = [...str];
  let i = 0;
  while (i < chars.length) {
    while (i < chars.length && !WORD_RE.test(chars[i])) i++;
    if (i >= chars.length) break;
    const word = [];
    while (i < chars.length && WORD_RE.test(chars[i])) word.push(lowerChar(chars[i++]));
    const buf = [' ', ' ', ...word, ' '];
    for (let j = 0; j + 3 <= buf.length; j++) set.add(trgmKey(buf.slice(j, j + 3)));
  }
  if (trgmCache.size > 20000) trgmCache.clear();
  trgmCache.set(str, set);
  return set;
}
export function similarity(a, b) {
  const A = trigrams(a);
  const B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const x of A) if (B.has(x)) common++;
  return Math.fround(common / Math.fround(A.size + B.size - common));
}
const TRGM_THRESHOLD = 0.3;
const trgmMatch = (a, b) => similarity(a, b) >= TRGM_THRESHOLD;

// =====================================================================
// LIKE / ILIKE（\ がエスケープ）。ILIKE は両辺を lower() してから比べる（Postgres と同じ）
// =====================================================================
const likeCache = new Map();
function likeRegex(pattern) {
  let re = likeCache.get(pattern);
  if (re) return re;
  let src = '';
  const cs = [...pattern];
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    if (c === '\\') {
      if (i + 1 >= cs.length) throw new RpcError('LIKE pattern must not end with escape character', '22025');
      src += escRe(cs[++i]);
    } else if (c === '%') src += '[\\s\\S]*';
    else if (c === '_') src += '[\\s\\S]';
    else src += escRe(c);
  }
  re = new RegExp(`^${src}$`, 'u');
  if (likeCache.size > 2000) likeCache.clear();
  likeCache.set(pattern, re);
  return re;
}
const escRe = (c) => c.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
const like = (str, pat) => str != null && pat != null && likeRegex(pat).test(str);
const ilike = (str, pat) => str != null && pat != null && likeRegex(pat.toLowerCase()).test(str.toLowerCase());

// =====================================================================
// 並び順（DB の照合順序は ICU en-US。同順位はバイト順で決める）、日時、行の変換
// =====================================================================
let collator;
function collate(a, b) {
  collator ??= new Intl.Collator('en-US');
  const c = collator.compare(a, b);
  if (c) return c;
  return a < b ? -1 : a > b ? 1 : 0;
}
// ORDER BY x ASC（NULL は最後）
const cmpText = (a, b) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : collate(a, b));

// jsonb / PostgREST が返す timestamptz の形（セッションは UTC）: 2026-07-14T04:42:18.726+00:00
export function pgTs(v) {
  if (v === null || v === undefined) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  let iso = d.toISOString(); // 2026-07-14T04:42:18.726Z
  iso = iso.replace(/\.(\d+)Z$/, (_, f) => (/^0+$/.test(f) ? '' : `.${f.replace(/0+$/, '')}`) + 'Z');
  return iso.replace(/Z$/, '+00:00');
}
// Postgres に渡す timestamptz 引数 → SQLite の保存形（ISO・Z）
function tsArg(v) {
  if (v === null || v === undefined) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new RpcError(`invalid input syntax for type timestamp with time zone: "${v}"`, '22007');
  return d.toISOString();
}
const nowIso = () => new Date().toISOString();
function dateArg(v) {
  if (v === null || v === undefined) return null;
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw new RpcError(`invalid input syntax for type date: "${v}"`, '22007');
    return d.toISOString().slice(0, 10);
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
}
function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const bool = (v) => (v === null || v === undefined ? null : v === 1 || v === true || v === '1' || v === 't' || v === 'true');
function intArg(v, name) {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'string' ? Number(v.trim()) : Number(v);
  if (!Number.isInteger(n)) throw new RpcError(`invalid input syntax for type integer: "${v}" (${name})`, '22P02');
  return n;
}
function boolArg(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return ['t', 'true', 'yes', 'on', '1'].includes(v.toLowerCase());
  return !!v;
}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// PostgREST と同じく、渡されなかった引数だけ既定値にする（null を明示したら null）
const arg = (args, k, def = null) => (has(args, k) ? args[k] : def);
function textArg(v) {
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
}
const btrim = (s) => s.replace(/^ +| +$/g, '');
const dbNum = (x) => (x === null || x === undefined ? null : Dec.from(x).toNumber());

// 行（SQLite の生値）を to_jsonb(row) の形に
const COST_MASTER_TYPES = { active: 'bool', created_at: 'ts', updated_at: 'ts' };
function rowJson(row, types = {}) {
  const o = {};
  for (const [k, v] of Object.entries(row)) {
    const t = types[k];
    if (v === null || v === undefined) o[k] = null;
    else if (t === 'bool') o[k] = bool(v);
    else if (t === 'ts') o[k] = pgTs(v);
    else if (t === 'num') o[k] = dbNum(v);
    else o[k] = v;
  }
  return o;
}

// =====================================================================
// 共通の読み出し
// =====================================================================
async function getSetting(ctx, key) {
  const r = await ctx.all('SELECT value FROM youkinavi_settings WHERE key = ?', [key]);
  return r.length ? D(r[0].value) : null;
}
async function getMaker(ctx, id) {
  if (id == null) return {};
  const r = await ctx.all('SELECT * FROM youkinavi_makers WHERE id = ?', [id]);
  return r[0] ?? {};
}
// 有効な商品の (id, name_key) 一覧。曖昧検索はこれを JS で総当たりする（GIN 索引の代わり）
async function activeKeys(ctx) {
  return ctx.all('SELECT id, name_key FROM youkinavi_cost_master WHERE active = 1 ORDER BY id', []);
}
async function costRow(ctx, id) {
  const r = await ctx.all('SELECT * FROM youkinavi_cost_master WHERE id = ?', [id]);
  return r[0] ?? null;
}
// 商品特定: 完全一致 → トリグラム最上位（quote / quote_set）
async function findItem(ctx, k, getKeys) {
  const exact = await ctx.all('SELECT * FROM youkinavi_cost_master WHERE active = 1 AND name_key = ? ORDER BY id LIMIT 1', [k]);
  if (exact.length) return { item: exact[0], fuzzy: false };
  let best = null;
  let bestSml = -1;
  for (const r of await getKeys()) {
    const sml = similarity(r.name_key, k);
    if (sml >= TRGM_THRESHOLD && sml > bestSml) {
      best = r;
      bestSml = sml;
    }
  }
  if (!best) return { item: null };
  return { item: await costRow(ctx, best.id), fuzzy: true };
}

const QUOTE_NOTES = [
  '単価はすべて税抜。決済後の送料追加は行わない（送料込み単価で確定）。',
  '見積書の価格表示は1段階のみ。備考に「◯ケース以上は価格調整いたします」と記載。',
];

// =====================================================================
// rpc
// =====================================================================
export const rpc = {
  // ---------------- メルマガ ----------------
  async mm_apply_event(args, ctx) {
    const id = intArg(arg(args, 'p_delivery_id'), 'p_delivery_id');
    const type = textArg(arg(args, 'p_type'));
    const at = tsArg(arg(args, 'p_at'));
    await ctx.all(
      `UPDATE mm_deliveries SET
         status = CASE
           WHEN ?1 = 'email.delivered' AND status IN ('sending', 'sent') THEN 'delivered'
           WHEN ?1 = 'email.bounced' THEN 'bounced'
           WHEN ?1 = 'email.complained' THEN 'complained'
           ELSE status END,
         delivered_at = CASE WHEN ?1 = 'email.delivered' THEN coalesce(delivered_at, ?2) ELSE delivered_at END,
         open_count = open_count + (?1 = 'email.opened'),
         first_opened_at = CASE WHEN ?1 = 'email.opened' THEN coalesce(first_opened_at, ?2) ELSE first_opened_at END,
         click_count = click_count + (?1 = 'email.clicked'),
         first_clicked_at = CASE WHEN ?1 = 'email.clicked' THEN coalesce(first_clicked_at, ?2) ELSE first_clicked_at END
       WHERE id = ?3`,
      [type, at, id],
    );
    return null;
  },

  async mm_campaign_stats(args, ctx) {
    const id = intArg(arg(args, 'p_campaign_id'), 'p_campaign_id');
    const r = await ctx.all(
      `SELECT
         count(*) AS total,
         count(CASE WHEN status = 'queued' THEN 1 END) AS queued,
         count(CASE WHEN status = 'sending' THEN 1 END) AS sending,
         count(CASE WHEN status IN ('sent', 'delivered', 'bounced', 'complained') THEN 1 END) AS sent,
         count(CASE WHEN status = 'delivered' OR delivered_at IS NOT NULL THEN 1 END) AS delivered,
         count(CASE WHEN status = 'bounced' THEN 1 END) AS bounced,
         count(CASE WHEN status = 'complained' THEN 1 END) AS complained,
         count(CASE WHEN status = 'failed' THEN 1 END) AS failed,
         count(CASE WHEN status = 'skipped' THEN 1 END) AS skipped,
         count(CASE WHEN open_count > 0 THEN 1 END) AS opened,
         count(CASE WHEN click_count > 0 THEN 1 END) AS clicked,
         count(CASE WHEN unsubscribed_at IS NOT NULL THEN 1 END) AS unsubscribed
       FROM mm_deliveries WHERE campaign_id = ?`,
      [id],
    );
    const o = {};
    for (const [k, v] of Object.entries(r[0])) o[k] = Number(v ?? 0);
    return o;
  },

  async mm_claim_batch(args, ctx) {
    const cid = intArg(arg(args, 'p_campaign_id'), 'p_campaign_id');
    const size = intArg(arg(args, 'p_size'), 'p_size');
    const batchNo = intArg(arg(args, 'p_batch_no'), 'p_batch_no');
    if (size !== null && size < 0) throw new RpcError('LIMIT must not be negative', '2201W');
    // UPDATE 1文なので取り出しは原子的（D1 は書き込みが直列なので FOR UPDATE SKIP LOCKED は不要）
    const rows = await ctx.all(
      `UPDATE mm_deliveries SET status = 'sending', batch_no = ?, claimed_at = ?
        WHERE id IN (SELECT id FROM mm_deliveries WHERE campaign_id = ? AND status = 'queued' ORDER BY id LIMIT ?)
        RETURNING *`,
      [batchNo, nowIso(), cid, size ?? -1],
    );
    const TS = ['claimed_at', 'sent_at', 'delivered_at', 'first_opened_at', 'first_clicked_at', 'unsubscribed_at'];
    return rows
      .map((r) => rowJson(r, Object.fromEntries(TS.map((c) => [c, 'ts']))))
      .sort((a, b) => a.id - b.id);
  },

  // ---------------- 容器ナビ：読み取り ----------------
  async youkinavi_search(args, ctx) {
    const q = textArg(arg(args, 'q'));
    const currentPrice = D(arg(args, 'current_price'));
    const limitN = intArg(arg(args, 'limit_n', 8), 'limit_n');
    const k = normKey(q);
    const margin = (await getSetting(ctx, 'margin_rate')) ?? D('0.25');
    if (k === '') return { error: '検索語が空です' };
    if (limitN !== null && limitN < 0) throw new RpcError('LIMIT must not be negative', '2201W');

    const keys = await activeKeys(ctx);
    // matched: exact(1.0) / prefix(0.9, 20件) / fuzzy(similarity, 上位20件)
    const best = new Map(); // id -> {score, match_type}
    const put = (id, score, type) => {
      const cur = best.get(id);
      if (!cur || score > cur.score) best.set(id, { score, match_type: type });
    };
    const exact = keys.filter((r) => r.name_key === k);
    for (const r of exact) put(r.id, Math.fround(1.0), 'exact');
    const prefixPat = `${k}%`;
    const prefix = keys.filter((r) => r.name_key !== k && like(r.name_key, prefixPat)).slice(0, 20);
    for (const r of prefix) put(r.id, Math.fround(0.9), 'prefix');
    const fuzzy = [];
    for (const r of keys) {
      const sml = similarity(r.name_key, k);
      if (sml >= TRGM_THRESHOLD) fuzzy.push({ id: r.id, sml });
    }
    fuzzy.sort((a, b) => b.sml - a.sml || a.id - b.id);
    for (const f of fuzzy.slice(0, 20)) put(f.id, f.sml, 'fuzzy');

    let ranked = [...best.entries()].map(([id, v]) => ({ id, ...v }));
    ranked.sort((a, b) => b.score - a.score || a.id - b.id);
    if (limitN !== null) ranked = ranked.slice(0, limitN);
    if (!ranked.length) {
      return { query: q, normalized_key: k, current_price: N(currentPrice), confidential_note: 'cost_price と floor_price は社外秘。顧客への提示・送信は禁止。', candidates: [] };
    }
    const ids = ranked.map((r) => r.id);
    const rows = await ctx.all(
      `SELECT c.*, m.freight_fee AS mk_freight_fee, m.motobarai AS mk_motobarai
         FROM youkinavi_cost_master c LEFT JOIN youkinavi_makers m ON m.id = c.maker_id
        WHERE c.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const onePlusMargin = Dec.from(1).add(margin);
    const candidates = ranked.map(({ id, score, match_type }) => {
      const e = byId.get(id);
      const priceNew = D(e.price_new);
      const sell = D(e.sell_price);
      const floor = priceNew ? priceNew.mul(onePlusMargin).round(2) : null;
      let verdict = null;
      if (currentPrice !== null) {
        if (sell !== null && sell.cmp(currentPrice) <= 0) verdict = '勝ち';
        else if (floor !== null && floor.cmp(currentPrice) <= 0) verdict = '戦える';
        else verdict = '負け';
      }
      const tokune =
        currentPrice !== null && floor !== null && floor.cmp(currentPrice) <= 0 && (sell === null || sell.cmp(currentPrice) > 0)
          ? { min: N(floor), max: N(currentPrice) }
          : null;
      return {
        code: e.code,
        name: e.name,
        maker: e.maker_name,
        nyusu: e.nyusu,
        status: e.status,
        match_type,
        // real → numeric は有効数字6桁、そのあと小数3桁に丸める
        score: N(Dec.from(Number(score).toPrecision(6)).round(3)),
        cost_price: N(priceNew),
        floor_price: N(floor),
        sell_price: N(sell),
        freight_fee: N(e.freight_fee_row ?? e.mk_freight_fee),
        motobarai: e.motobarai_row ?? e.mk_motobarai,
        verdict,
        tokune_range: tokune,
      };
    });
    return {
      query: q,
      normalized_key: k,
      current_price: N(currentPrice),
      confidential_note: 'cost_price と floor_price は社外秘。顧客への提示・送信は禁止。',
      candidates,
    };
  },

  async youkinavi_quote(args, ctx) {
    const q = textArg(arg(args, 'q'));
    const qty = intArg(arg(args, 'qty'), 'qty');
    const mode = textArg(arg(args, 'mode', 'own'));
    const pref = textArg(arg(args, 'pref'));
    const k = normKey(q);
    const margin = (await getSetting(ctx, 'margin_rate')) ?? D('0.25');
    const stdShip = (await getSetting(ctx, 'standard_shipping')) ?? D('800');
    const freeLine = (await getSetting(ctx, 'free_shipping_line')) ?? D('5000');
    const steps = [];
    const warnings = [];
    if (qty === null || qty <= 0) return { error: '数量（ケース数）は1以上を指定してください' };
    // mode が NULL のとき NOT IN は NULL → 通過する（Postgres と同じ）
    if (mode !== null && !['own', 'direct'].includes(mode)) return { error: 'modeは own（自社配送）または direct（直送）を指定してください' };

    const { item, fuzzy } = await findItem(ctx, k, () => activeKeys(ctx));
    if (!item) return { error: `「${S(q)}」に一致する商品が見つかりません。youkinavi_searchで候補を確認してください。` };
    if (fuzzy) warnings.push(`完全一致なし。最も近い「${S(item.name)}」で計算しています。`);
    if (item.price_new === null) return { error: `「${S(item.name)}」は原価未設定（状態: ${S(item.status ?? '不明')}）のため計算できません` };
    if (item.status === '廃番') warnings.push(`この商品は「${S(item.status)}」です。対応品の提案を検討してください。`);

    const mk = await getMaker(ctx, item.maker_id);
    const price = D(item.price_new);
    const onePlus = Dec.from(1).add(margin);
    const base = price.mul(onePlus).round(2);
    steps.push(`基準売価 = 仕入原価 ${S(price)}円 × ${S(onePlus)} = ${S(base)}円/枚`);
    let unit = null;
    if (mode === 'own') {
      const r = freeLine.divRound(base, 0);
      const denom = r.cmp(1) >= 0 ? r : Dec.from(1);
      unit = base.mul(denom).add(stdShip).divRound(denom, 2); // round(base + std_ship / denom, 2)
      steps.push(`頭割り分母 = ROUND(${S(freeLine)}円 ÷ ${S(base)}円) = ${S(denom)}`, `提示単価 = ${S(base)}円 + ${S(stdShip)}円 ÷ ${S(denom)} = ${S(unit)}円/枚`);
    } else if (mk.motobarai_cases != null && qty >= mk.motobarai_cases) {
      unit = base;
      steps.push(`直送: ${qty}ケース ≧ 元払い条件${S(mk.motobarai_cases)}ケース → 送料なし、提示単価 = 基準売価 ${S(base)}円/枚`);
    } else {
      warnings.push(
        mk.motobarai_cases == null
          ? `メーカー「${S(mk.name ?? item.maker_name)}」の元払い条件（${S(mk.motobarai ?? '不明')}）が数値化できないため、直送は要個別確認です。`
          : `${qty}ケースは元払い条件（${S(mk.motobarai_cases)}ケース以上）未満です。直送の送料頭割り分母が未確定（テンドール確認中）のため要個別確認です。`,
      );
    }
    if (pref === '北海道' || pref === '沖縄県') warnings.push(`${pref}は全国一律送料の自動計算対象外です。個別に送料を確認してください。`);
    const nyusu = item.nyusu;
    return {
      product: { code: item.code, name: item.name, maker: item.maker_name, nyusu, status: item.status },
      mode,
      qty_cases: qty,
      unit_price: N(unit),
      case_price: unit !== null && nyusu !== null ? N(unit.mul(nyusu).round(0)) : null,
      total: unit !== null && nyusu !== null ? N(unit.mul(nyusu).mul(qty).round(0)) : null,
      cost_price: N(price),
      floor_price: N(base),
      calc_steps: steps,
      warnings,
      notes: QUOTE_NOTES,
      confidential_note: 'cost_price と floor_price は社外秘。顧客への提示・送信は禁止。',
    };
  },

  async youkinavi_quote_set(args, ctx) {
    let items = arg(args, 'items');
    if (typeof items === 'string') items = parsePgTextArray(items);
    const qty = intArg(arg(args, 'qty'), 'qty');
    const mode = textArg(arg(args, 'mode', 'own'));
    const pref = textArg(arg(args, 'pref'));
    const stdShip = (await getSetting(ctx, 'standard_shipping')) ?? D('800');
    const freeLine = (await getSetting(ctx, 'free_shipping_line')) ?? D('5000');
    if (items === null || items === undefined || !Array.isArray(items) || items.length === 0) return { error: 'itemsに1品目以上を指定してください' };
    if (items.length > 5) return { error: 'セットは最大5品目までです' };
    if (qty === null || qty <= 0) return { error: '数量は1以上を指定してください' };
    if (mode !== null && !['own', 'direct', 'bara'].includes(mode)) return { error: 'modeは own（自社配送・ケース）/ direct（直送）/ bara（バラ売り）のいずれかを指定してください' };

    const margin =
      mode === 'direct'
        ? (await getSetting(ctx, 'margin_rate_direct')) ?? D('0.15')
        : mode === 'bara'
          ? (await getSetting(ctx, 'margin_rate_bara')) ?? D('0.25')
          : (await getSetting(ctx, 'margin_rate')) ?? D('0.25');
    const onePlus = Dec.from(1).add(margin);
    let keysP = null; // 曖昧検索が要るときだけ一度読む
    const getKeys = () => (keysP ??= activeKeys(ctx));
    let firstMaker = null;
    let makersDiffer = false;
    let nyusuSet = null;
    let nyusuDiffer = false;
    let costSum = Dec.from(0);
    const details = [];
    const steps = [];
    const warnings = [];
    for (const raw of items) {
      const q = textArg(raw);
      const k = normKey(q);
      const { item, fuzzy } = await findItem(ctx, k, getKeys);
      if (!item) return { error: `「${S(q)}」に一致する商品が見つかりません。youkinavi_searchで候補を確認してください。` };
      if (fuzzy) warnings.push(`「${S(q)}」は完全一致なし。最も近い「${S(item.name)}」で計算しています。`);
      if (item.price_new === null) return { error: `「${S(item.name)}」は原価未設定（状態: ${S(item.status ?? '不明')}）のため計算できません` };
      if (item.status === '廃番') warnings.push(`「${S(item.name)}」は廃番です。対応品の提案を検討してください。`);
      if (firstMaker === null) firstMaker = item.maker_id;
      else if (item.maker_id !== firstMaker) makersDiffer = true;
      if (nyusuSet === null) nyusuSet = item.nyusu;
      else if (item.nyusu !== nyusuSet) nyusuDiffer = true;
      const price = D(item.price_new);
      costSum = costSum.add(price);
      details.push({
        code: item.code,
        name: item.name,
        maker: item.maker_name,
        nyusu: item.nyusu,
        cost_price: N(price),
        floor_price: N(price.mul(onePlus).round(2)),
        status: item.status,
      });
    }
    if (makersDiffer) warnings.push('セット内でメーカーが異なります。直送条件は先頭品目のメーカーで判定しています。');
    if (nyusuDiffer) warnings.push('セット内で入数が異なります。ケース金額・合計は先頭品目の入数で計算しています。実際の梱包単位を確認してください。');
    const mk = await getMaker(ctx, firstMaker);
    const base = costSum.mul(onePlus).round(2);
    const label = mode === 'direct' ? '直送' : mode === 'bara' ? 'バラ' : '自社配送';
    steps.push(
      `セット原価 = ${S(costSum)}円/セット（${items.length}品目合算）`,
      `基準売価 = ${S(costSum)}円 × ${S(onePlus)}（${label}マージン${S(margin.mul(100).round(0))}%） = ${S(base)}円/セット`,
    );
    let unit = null;
    if (mode === 'direct') {
      if (mk.motobarai_cases != null && qty >= mk.motobarai_cases) {
        unit = base;
        steps.push(`直送: ${qty}ケース ≧ 元払い条件${S(mk.motobarai_cases)}ケース → 送料なし、提示単価 = 基準売価 ${S(base)}円/セット`);
      } else {
        warnings.push(
          mk.motobarai_cases == null
            ? `メーカー「${S(mk.name ?? '不明')}」の元払い条件（${S(mk.motobarai ?? '不明')}）が数値化できないため、直送は要個別確認です。`
            : `${qty}ケースは元払い条件（${S(mk.motobarai_cases)}ケース以上）未満です。直送の送料頭割り分母が未確定（テンドール確認中）のため要個別確認です。`,
        );
      }
    } else {
      const r = freeLine.divRound(base, 0);
      const denom = r.cmp(1) >= 0 ? r : Dec.from(1);
      unit = base.mul(denom).add(stdShip).divRound(denom, 2);
      steps.push(`頭割り分母 = ROUND(${S(freeLine)}円 ÷ ${S(base)}円) = ${S(denom)}`, `提示単価 = ${S(base)}円 + ${S(stdShip)}円 ÷ ${S(denom)} = ${S(unit)}円/セット`);
    }
    if (pref === '北海道' || pref === '沖縄県') warnings.push(`${pref}は全国一律送料の自動計算対象外です。個別に送料を確認してください。`);
    return {
      items: details,
      item_count: items.length,
      mode,
      margin_rate: N(margin),
      qty_cases: qty,
      unit_price: N(unit),
      case_price: unit !== null && nyusuSet !== null ? N(unit.mul(nyusuSet).round(0)) : null,
      total: unit !== null && nyusuSet !== null ? N(unit.mul(nyusuSet).mul(qty).round(0)) : null,
      cost_price_set: N(costSum),
      floor_price_set: N(base),
      calc_steps: steps,
      warnings,
      notes: QUOTE_NOTES,
      confidential_note: 'cost_price_set と floor_price_set、items内のcost_price/floor_priceは社外秘。顧客への提示・送信は禁止。',
    };
  },

  async youkinavi_freight(args, ctx) {
    const pMaker = textArg(arg(args, 'p_maker'));
    const pPref = textArg(arg(args, 'p_pref'));
    let makers = null;
    let rules = null;
    let pref = null;
    const makerJson = (m) => {
      const o = rowJson(m, { freight_fee: 'num', needs_check: 'bool' });
      delete o.created_at;
      delete o.updated_at;
      return o;
    };
    if (pMaker !== null) {
      const pat = `%${pMaker}%`;
      const ms = (await ctx.all('SELECT * FROM youkinavi_makers ORDER BY rowid', [])).filter((m) => ilike(m.name, pat));
      if (ms.length) makers = ms.map(makerJson);
      const rs = (await ctx.all('SELECT * FROM youkinavi_maker_freight_rules ORDER BY id', [])).filter((r) => ilike(r.maker_name, pat));
      if (rs.length) rules = rs.map((r) => rowJson(r));
    }
    if (pPref !== null) {
      const r = await ctx.all('SELECT * FROM youkinavi_pref_freight WHERE pref IN (?, ?, ?, ?) ORDER BY rowid', [pPref, `${pPref}県`, `${pPref}府`, `${pPref}都`]);
      if (r.length) pref = rowJson(r[0], { p_2kg: 'num', s_5kg: 'num', m_10kg: 'num', l_20kg: 'num' });
    }
    if (pMaker === null && pPref === null) {
      const ms = await ctx.all('SELECT * FROM youkinavi_makers', []);
      ms.sort((a, b) => cmpText(a.id, b.id));
      if (ms.length) makers = ms.map(makerJson);
    }
    return { makers: makers ?? [], special_rules: rules ?? [], pref_tariff: pref };
  },

  async youkinavi_history(args, ctx) {
    const from = dateArg(arg(args, 'p_from'));
    const to = dateArg(arg(args, 'p_to'));
    const code = textArg(arg(args, 'p_code'));
    const limitN = intArg(arg(args, 'limit_n', 50), 'limit_n');
    if (limitN !== null && limitN < 0) throw new RpcError('LIMIT must not be negative', '2201W');
    const where = [];
    const params = [];
    // date → timestamptz はセッションの時間帯（UTC）の 0 時
    if (from !== null) {
      where.push('created_at >= ?');
      params.push(`${from}T00:00:00.000Z`);
    }
    if (to !== null) {
      where.push('created_at < ?');
      params.push(`${addDays(to, 1)}T00:00:00.000Z`);
    }
    if (code !== null) {
      where.push('code = ?');
      params.push(code);
    }
    const rows = await ctx.all(
      `SELECT * FROM youkinavi_price_history ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
      [...params, limitN ?? -1],
    );
    return rows.map((r) => rowJson(r, { old_price: 'num', new_price: 'num', created_at: 'ts' }));
  },

  async youkinavi_makers_list(_args, ctx) {
    const ms = await ctx.all('SELECT id, name FROM youkinavi_makers', []);
    ms.sort((a, b) => cmpText(a.id, b.id));
    return ms.map((m) => ({ id: m.id, name: m.name }));
  },

  async youkinavi_master_list(args, ctx) {
    const search = textArg(arg(args, 'p_search'));
    const makerId = textArg(arg(args, 'p_maker_id'));
    const status = textArg(arg(args, 'p_status'));
    const inclInactive = boolArg(arg(args, 'p_include_inactive', false));
    const pLimit = intArg(arg(args, 'p_limit', 50), 'p_limit');
    const pOffset = intArg(arg(args, 'p_offset', 0), 'p_offset');
    const k = search !== null && btrim(search) !== '' ? normKey(search) : null;
    // least / greatest は NULL を無視する
    const lim = pLimit === null ? 200 : Math.min(pLimit, 200);
    const off = pOffset === null ? 0 : Math.max(pOffset, 0);
    if (lim < 0) throw new RpcError('LIMIT must not be negative', '2201W');

    const where = [];
    const params = [];
    if (inclInactive !== true) where.push('active = 1'); // (NULL or active) も active のときだけ真
    if (makerId !== null) {
      where.push('maker_id = ?');
      params.push(makerId);
    }
    if (status !== null) {
      where.push('status = ?');
      params.push(status);
    }
    let rows = await ctx.all(
      `SELECT id, maker_id, maker_name, code, name, material, nyusu, price_old, price_new, sell_price, status, jisseki,
              freight_fee_row, motobarai_row, note, source, active, updated_at, name_key
         FROM youkinavi_cost_master ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
      params,
    );
    if (k !== null) {
      const p1 = `%${k}%`;
      const p2 = `%${btrim(search)}%`;
      rows = rows.filter((c) => like(c.name_key, p1) || ilike(c.code, p2));
    }
    rows.sort((a, b) => cmpText(a.maker_id, b.maker_id) || cmpText(a.code, b.code) || a.id - b.id);
    const page = rows.slice(off, off + lim).map((c) => {
      const { name_key, ...r } = c;
      return rowJson(r, {
        price_old: 'num', price_new: 'num', sell_price: 'num', jisseki: 'num', freight_fee_row: 'num', active: 'bool', updated_at: 'ts',
      });
    });
    return { total: rows.length, rows: page };
  },

  async youkinavi_settings_list(_args, ctx) {
    const rows = await ctx.all('SELECT * FROM youkinavi_settings', []);
    rows.sort((a, b) => cmpText(a.key, b.key));
    return rows.map((r) => rowJson(r, { value: 'num', updated_at: 'ts' }));
  },

  // ---------------- 容器ナビ：書き込み ----------------
  async youkinavi_cost_upsert(args, ctx) {
    const pCode = textArg(arg(args, 'p_code'));
    const pName = textArg(arg(args, 'p_name'));
    const pPrice = D(arg(args, 'p_price'));
    const pOperator = textArg(arg(args, 'p_operator'));
    const pMakerId = textArg(arg(args, 'p_maker_id'));
    const pNyusu = intArg(arg(args, 'p_nyusu'), 'p_nyusu');
    const pStatus = textArg(arg(args, 'p_status'));
    const pSource = textArg(arg(args, 'p_source'));
    const pForce = boolArg(arg(args, 'p_force', false));

    if (pOperator === null || btrim(pOperator) === '') return { result: 'blocked', reason: '操作者名（operator）は必須です' };
    if (pPrice === null || pPrice.cmp(0) <= 0) return { result: 'blocked', reason: '単価は0より大きい値を指定してください' };

    const found =
      pCode !== null
        ? await ctx.all('SELECT * FROM youkinavi_cost_master WHERE code = ? ORDER BY id LIMIT 1', [pCode])
        : await ctx.all('SELECT * FROM youkinavi_cost_master WHERE name_key = ? ORDER BY id LIMIT 1', [normKey(pName)]);
    const existing = found[0];
    if (existing) {
      const oldPrice = D(existing.price_new);
      if (oldPrice !== null && oldPrice.cmp(0) > 0) {
        const diff = pPrice.sub(oldPrice).abs();
        // change_rate > 0.5 ⇔ |差| > 0.5 × 旧単価
        if (diff.cmp(oldPrice.mul('0.5')) > 0 && !pForce) {
          const pct = diff.mul(100).divRound(oldPrice, 1); // round(change_rate * 100, 1)
          return {
            result: 'blocked',
            reason: `価格変動が±50%を超えています（${S(oldPrice)}円 → ${S(pPrice)}円、${S(pct)}%）。打ち間違いでないことを確認し、force=true で再実行してください。`,
          };
        }
      }
      await ctx.batch([
        {
          sql: `UPDATE youkinavi_cost_master
                   SET price_old = ?, price_new = ?, status = coalesce(?, status), nyusu = coalesce(?, nyusu),
                       source = coalesce(?, source), updated_at = ?
                 WHERE id = ?`,
          params: [dbNum(existing.price_new), pPrice.toNumber(), pStatus, pNyusu, pSource, nowIso(), existing.id],
        },
        {
          sql: `INSERT INTO youkinavi_price_history (cost_master_id, code, name, old_price, new_price, action, operator, source)
                VALUES (?, ?, ?, ?, ?, 'update', ?, ?)`,
          params: [existing.id, existing.code, existing.name, dbNum(existing.price_new), pPrice.toNumber(), pOperator, pSource],
        },
      ]);
      return { result: 'updated', id: existing.id, name: existing.name, old_price: N(oldPrice), new_price: N(pPrice) };
    }
    const res = await ctx.batch([
      {
        sql: `INSERT INTO youkinavi_cost_master (maker_id, code, name, name_key, nyusu, price_new, status, source)
              VALUES (?, ?, ?, ?, ?, ?, coalesce(?, '新規登録'), ?) RETURNING id`,
        params: [pMakerId, pCode, pName, normKey(pName), pNyusu, pPrice.toNumber(), pStatus, pSource],
      },
      {
        sql: `INSERT INTO youkinavi_price_history (cost_master_id, code, name, old_price, new_price, action, operator, source)
              VALUES (last_insert_rowid(), ?, ?, NULL, ?, 'create', ?, ?)`,
        params: [pCode, pName, pPrice.toNumber(), pOperator, pSource],
      },
    ]);
    const newId = res[0][0].id;
    return { result: 'created', id: newId, name: pName, new_price: N(pPrice) };
  },

  async youkinavi_master_save(args, ctx) {
    const pId = intArg(arg(args, 'p_id'), 'p_id');
    const pOperator = textArg(arg(args, 'p_operator'));
    const pCode = textArg(arg(args, 'p_code'));
    const pName = textArg(arg(args, 'p_name'));
    const pMakerId = textArg(arg(args, 'p_maker_id'));
    const pNyusu = intArg(arg(args, 'p_nyusu'), 'p_nyusu');
    const pPrice = D(arg(args, 'p_price_new'));
    const pSell = D(arg(args, 'p_sell_price'));
    const pStatus = textArg(arg(args, 'p_status'));
    const pNote = textArg(arg(args, 'p_note'));
    const pSource = textArg(arg(args, 'p_source'));
    const pActive = boolArg(arg(args, 'p_active'));
    const pForce = boolArg(arg(args, 'p_force', false));

    if (pOperator === null || btrim(pOperator) === '') return { result: 'blocked', reason: '操作者名は必須です' };

    if (pId !== null) {
      const existing = await costRow(ctx, pId);
      if (!existing) return { result: 'blocked', reason: `ID ${pId} の商品が見つかりません` };
      const oldPrice = D(existing.price_new);
      if (pPrice !== null) {
        if (pPrice.cmp(0) <= 0) return { result: 'blocked', reason: '単価は0より大きい値を指定してください' };
        if (oldPrice !== null && oldPrice.cmp(0) > 0) {
          const diff = pPrice.sub(oldPrice).abs();
          if (diff.cmp(oldPrice.mul('0.5')) > 0 && !pForce) {
            return { result: 'blocked', reason: `価格変動が±50%を超えています（${S(oldPrice)}円 → ${S(pPrice)}円）。確認の上、強制適用で再実行してください。` };
          }
        }
      }
      const newName = pName ?? existing.name;
      const stmts = [
        {
          sql: `UPDATE youkinavi_cost_master SET
                  code = coalesce(?1, code),
                  name = coalesce(?2, name),
                  name_key = ?3,
                  maker_id = coalesce(?4, maker_id),
                  maker_name = coalesce((SELECT m.name FROM youkinavi_makers m WHERE m.id = coalesce(?4, youkinavi_cost_master.maker_id)), maker_name),
                  nyusu = coalesce(?5, nyusu),
                  price_old = CASE WHEN ?6 IS NOT NULL AND ?6 <> price_new THEN price_new ELSE price_old END,
                  price_new = coalesce(?6, price_new),
                  sell_price = coalesce(?7, sell_price),
                  status = coalesce(?8, status),
                  note = coalesce(?9, note),
                  source = coalesce(?10, source),
                  active = coalesce(?11, active),
                  updated_at = ?12
                WHERE id = ?13`,
          params: [
            pCode, pName, normKey(newName), pMakerId, pNyusu, pPrice ? pPrice.toNumber() : null, pSell ? pSell.toNumber() : null,
            pStatus, pNote, pSource, pActive === null ? null : pActive ? 1 : 0, nowIso(), pId,
          ],
        },
      ];
      const hist = `INSERT INTO youkinavi_price_history (cost_master_id, code, name, old_price, new_price, action, operator, source)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
      if (pPrice !== null && (oldPrice === null || pPrice.cmp(oldPrice) !== 0)) {
        stmts.push({ sql: hist, params: [pId, existing.code, existing.name, dbNum(existing.price_new), pPrice.toNumber(), 'update', pOperator, pSource ?? '管理画面'] });
      }
      if (pActive !== null && pActive !== bool(existing.active)) {
        stmts.push({
          sql: hist,
          params: [pId, existing.code, existing.name, dbNum(existing.price_new), dbNum(existing.price_new), pActive ? 'reactivate' : 'discontinue', pOperator, '管理画面'],
        });
      }
      await ctx.batch(stmts);
      return { result: 'updated', id: pId };
    }

    // 新規登録
    if (pName === null || btrim(pName) === '') return { result: 'blocked', reason: '商品名は必須です' };
    if (pPrice === null || pPrice.cmp(0) <= 0) return { result: 'blocked', reason: '単価は0より大きい値を指定してください' };
    const res = await ctx.batch([
      {
        sql: `INSERT INTO youkinavi_cost_master (maker_id, maker_name, code, name, name_key, nyusu, price_new, sell_price, status, note, source)
              VALUES (?1, (SELECT name FROM youkinavi_makers WHERE id = ?1), ?2, ?3, ?4, ?5, ?6, ?7, coalesce(?8, '新規登録'), ?9, coalesce(?10, '管理画面'))
              RETURNING id`,
        params: [pMakerId, pCode, pName, normKey(pName), pNyusu, pPrice.toNumber(), pSell ? pSell.toNumber() : null, pStatus, pNote, pSource],
      },
      {
        sql: `INSERT INTO youkinavi_price_history (cost_master_id, code, name, old_price, new_price, action, operator, source)
              VALUES (last_insert_rowid(), ?, ?, NULL, ?, 'create', ?, coalesce(?, '管理画面'))`,
        params: [pCode, pName, pPrice.toNumber(), pOperator, pSource],
      },
    ]);
    return { result: 'created', id: res[0][0].id };
  },

  async youkinavi_settings_update(args, ctx) {
    const pKey = textArg(arg(args, 'p_key'));
    const pValue = D(arg(args, 'p_value'));
    const pOperator = textArg(arg(args, 'p_operator'));
    if (pOperator === null || btrim(pOperator) === '') return { result: 'blocked', reason: '操作者名は必須です' };
    if (pValue === null || pValue.cmp(0) < 0) return { result: 'blocked', reason: '値は0以上を指定してください' };
    const r = await ctx.all('SELECT value FROM youkinavi_settings WHERE key = ?', [pKey]);
    if (!r.length) return { result: 'blocked', reason: `設定キー「${S(pKey)}」は存在しません` };
    const old = r[0].value;
    await ctx.batch([
      { sql: 'UPDATE youkinavi_settings SET value = ?, updated_at = ? WHERE key = ?', params: [pValue.toNumber(), nowIso(), pKey] },
      {
        sql: `INSERT INTO youkinavi_price_history (code, name, old_price, new_price, action, operator, source)
              VALUES (?, ?, ?, ?, 'setting_update', ?, '管理画面')`,
        params: [pKey, `設定: ${pKey}`, dbNum(old), pValue.toNumber(), pOperator],
      },
    ]);
    return { result: 'updated', key: pKey, old_value: N(old), new_value: N(pValue) };
  },
};

// text[] が '{a,b}' の文字列で来たとき用
function parsePgTextArray(s) {
  const t = s.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) throw new RpcError(`malformed array literal: "${s}"`, '22P02');
  const body = t.slice(1, -1);
  const out = [];
  let i = 0;
  while (i < body.length) {
    if (body[i] === '"') {
      let v = '';
      i++;
      while (i < body.length && body[i] !== '"') {
        if (body[i] === '\\') i++;
        v += body[i++];
      }
      i++;
      out.push(v);
    } else {
      let j = body.indexOf(',', i);
      if (j < 0) j = body.length;
      const v = body.slice(i, j).trim();
      out.push(v.toUpperCase() === 'NULL' ? null : v);
      i = j;
    }
    if (body[i] === ',') i++;
  }
  return out;
}

// =====================================================================
// afterWrite：生成列
// =====================================================================
// Postgres の lower()（ICU）＝ JS の toLowerCase、NORMALIZE(x, NFKC) ＝ normalize('NFKC')
const cz = (v) => (v === null || v === undefined ? '' : String(v));
export function bcartCustomerSearch(r) {
  const s = `${cz(r.comp_name)} ${cz(r.comp_name_kana)} ${cz(r.department)} ${cz(r.parent_name)} ${cz(r.tel)} ${String(r.id)}`;
  return { search_text: s.toLowerCase(), search_key: s.normalize('NFKC').toLowerCase() };
}
export function bcartSetSearch(r) {
  const s = `${cz(r.product_name)} ${cz(r.name)} ${cz(r.product_no)} ${cz(r.maker_code)}`;
  return { search_text: s.toLowerCase(), search_key: s.normalize('NFKC').toLowerCase() };
}

// 変わった行だけ UPDATE ... FROM json_each(?) でまとめて書き戻す
async function patchGenerated(table, rows, ctx, calc, pk = 'id') {
  const changes = [];
  const out = rows.map((r) => {
    const g = calc(r);
    const diff = Object.keys(g).some((c) => r[c] !== g[c]);
    if (!diff) return r;
    changes.push({ id: r[pk], ...g });
    return { ...r, ...g };
  });
  if (!changes.length) return out;
  const cols = Object.keys(changes[0]).filter((c) => c !== 'id');
  const set = cols.map((c) => `"${c}" = json_extract(j.value, '$.${c}')`).join(', ');
  const sql = `UPDATE "${table}" SET ${set} FROM json_each(?) AS j WHERE "${table}"."${pk}" = json_extract(j.value, '$.id')`;
  const stmts = [];
  let chunk = [];
  let size = 0;
  for (const c of changes) {
    const len = JSON.stringify(c).length;
    if (chunk.length && (chunk.length >= 500 || size + len > 500_000)) {
      stmts.push({ sql, params: [JSON.stringify(chunk)] });
      chunk = [];
      size = 0;
    }
    chunk.push(c);
    size += len;
  }
  if (chunk.length) stmts.push({ sql, params: [JSON.stringify(chunk)] });
  await ctx.batch(stmts);
  return out;
}

export const afterWrite = {
  youkinavi_cost_master: (rows, ctx) => patchGenerated('youkinavi_cost_master', rows, ctx, (r) => ({ name_key: normKey(r.name) })),
  dp_bcart_customers: (rows, ctx) => patchGenerated('dp_bcart_customers', rows, ctx, bcartCustomerSearch),
  dp_bcart_sets: (rows, ctx) => patchGenerated('dp_bcart_sets', rows, ctx, bcartSetSearch),
};

export { Dec };
