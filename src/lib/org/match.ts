/**
 * 企業・店舗の割り当ての規則と、同じ企業の引き当て（計算だけ。DBには触らない）
 *   設計書: 企業店舗専用ページ_設計書_v0.1_20261213.md
 *
 *   Bカートの会員 = 発注するログイン。企業と店舗は業務ポータルで持つ。
 *   自動で決めるのは親会員だけ。名前・電話・メールの一致は「候補」にとどめ、人が決める。
 */

/** 親会員の欄に入っている自社。企業にしない */
export const TEST_PARENTS = ['テンドール物流']

/** メールの@以降が同じでも手がかりにしない（無料メール・携帯） */
const FREE_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.co.jp', 'yahoo.com', 'ymail.ne.jp', 'icloud.com', 'me.com', 'mac.com', 'outlook.jp', 'outlook.com',
  'hotmail.com', 'hotmail.co.jp', 'live.jp', 'msn.com', 'docomo.ne.jp', 'ezweb.ne.jp', 'au.com', 'softbank.ne.jp', 'i.softbank.jp',
  'nifty.com', 'ocn.ne.jp', 'biglobe.ne.jp', 'so-net.ne.jp', 'plala.or.jp', 'aol.com', 'excite.co.jp', 'mail.com', 'proton.me', 'protonmail.com',
])

const CORP = /株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|\(株\)|（株）|㈱|\(有\)|（有）|㈲|\(同\)|（同）/

/** 法人名かどうか（「株式会社」などが入っている） */
export const isCorpName = (s: string | null | undefined) => CORP.test((s ?? '').normalize('NFKC')) || CORP.test(s ?? '')

/** 比べるためにそろえる：全角半角・大文字小文字・法人の種類・空白・記号 */
export function normName(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKC').toLowerCase()
    .replace(/【[^】]*】/g, '')
    .replace(/株式会社|有限会社|合同会社|合資会社|合名会社|一般社団法人|\(株\)|\(有\)|\(同\)|様$|御中$/g, '')
    .replace(/[\s・\-‐－ー.,、。&'’"()[\]「」/]/g, '')
}

/** 配送先の名前の頭に付いている番号（【700001】）を外す */
export const cleanStoreName = (s: string | null | undefined) => (s ?? '').replace(/^\s*【[^】]*】\s*/, '').replace(/\s+/g, ' ').trim()

export const telDigits = (s: string | null | undefined) => {
  const d = (s ?? '').replace(/\D/g, '')
  return d.length >= 9 ? d : ''
}

export const emailDomain = (email: string | null | undefined) => {
  const m = (email ?? '').trim().toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})$/)
  return m ? m[1] : null
}
/** プロバイダ・海外の無料メールなど、企業のものではないドメイン */
const SHARED_DOMAINS = new Set(['qq.com', '163.com', '126.com', 'naver.com', 'gol.com', 'rakumail.jp', 'mail.talknote.com'])
export const usableDomain = (d: string | null | undefined) => (d && !FREE_DOMAINS.has(d) && !SHARED_DOMAINS.has(d) && !d.endsWith('.ne.jp') ? d : '')

export interface Customer {
  id: number; comp_name: string; department: string | null; parent_name: string | null; pref: string | null
  tel: string | null; email_domain: string | null
}
export interface Destination { id: number; customer_id: number; comp_name: string; department: string | null; pref: string | null }

export interface StorePlan { destination_id: number | null; name: string; pref: string | null }
export interface LoginPlan {
  customer_id: number
  test: boolean                 // 自社。企業にしない
  sales_rep: string | null      // 営業担当（親会員の欄に担当の名前が入っているとき）
  seed_key: string              // c:会員ID（この会員で1社） / p:親会員名（親が企業）
  org_name: string
  hq_name: string | null        // 本部（子が法人名のときの親）
  stores: StorePlan[]
}

/** 部署名が店舗名らしいか（「〜店」。「代表取締役」「営業部」などは店舗名にしない） */
const looksLikeStore = (dep: string | null | undefined) => !!dep && /店/.test(dep) && !/店長|店舗開発|店舗運営/.test(dep)

/** 会員そのものを店舗とするときの店舗名 */
export function selfStoreName(c: Pick<Customer, 'id' | 'comp_name' | 'department'>): string {
  const name = c.comp_name.trim()
  if (looksLikeStore(c.department)) return isCorpName(name) || !name ? c.department!.trim() : `${name} ${c.department!.trim()}`
  return name || c.department?.trim() || `会員 ${c.id}`
}

/**
 * 1会員の割り当ての案
 *   親会員が自社 → 外す
 *   親会員が営業担当の名前 → 親会員はないものとして扱い、担当として覚える
 *   親会員あり・子が法人名 → 子で1社。親は本部
 *   親会員あり・子が店舗名 → 親が企業。子はその店舗のログイン
 *   親会員なし → この会員で1社
 *   店舗 = 配送先。配送先がなければ会員そのもの
 */
export function planLogin(c: Customer, dests: Destination[], reps: readonly string[]): LoginPlan {
  const named = (c.parent_name ?? '').trim()
  const sales_rep = reps.includes(named) ? named : null
  const parent = sales_rep ? '' : named
  const stores: StorePlan[] = dests.length
    ? dests.map((d) => ({ destination_id: d.id, name: cleanStoreName([d.comp_name, d.department].filter(Boolean).join(' ')) || `配送先 ${d.id}`, pref: d.pref }))
    : [{ destination_id: null, name: selfStoreName(c), pref: c.pref }]
  const own = { seed_key: `c:${c.id}`, org_name: c.comp_name.trim() || c.department?.trim() || `会員 ${c.id}` }
  if (parent && TEST_PARENTS.includes(parent)) return { customer_id: c.id, test: true, sales_rep, ...own, hq_name: null, stores }
  if (parent && !isCorpName(c.comp_name) && normName(c.comp_name) !== normName(parent)) {
    return { customer_id: c.id, test: false, sales_rep, seed_key: `p:${parent}`, org_name: parent, hq_name: null, stores }
  }
  return { customer_id: c.id, test: false, sales_rep, ...own, hq_name: parent && normName(parent) !== normName(c.comp_name) ? parent : null, stores }
}

// =============================================================
// 同じ企業かも（候補）
// =============================================================
/** 企業ごとの、比べる材料 */
export interface OrgFacts { org_id: number; names: string[]; tels: string[]; domains: string[] }
/** auto = 企業名もメールの@以降も同じ。確かめるまでもなく同じ企業として扱う */
export interface Hint { key: string; strength: 1 | 2 | 3; reasons: string[]; org_ids: number[]; auto: boolean }

const MIN_PART = 4        // 部分一致：短い方が4文字以上
const TOO_COMMON = 6      // 6社以上に当たる名前は、ありふれた言葉として名前だけでは候補にしない

/**
 * 企業どうしの「同じ企業かも」を組にして返す。
 *   名前が完全一致 / 名前が部分一致 / 電話番号が同じ / メールの@以降が同じ
 *   同じ顔ぶれの組は1つにまとめ、理由を重ねる。名前＋（電話かメール）は強い。
 */
export function sameOrgHints(orgs: OrgFacts[]): Hint[] {
  const byKey = new Map<string, { reason: string; ids: Set<number>; kind: 'name' | 'part' | 'tel' | 'dom' }>()
  const put = (key: string, reason: string, kind: 'name' | 'part' | 'tel' | 'dom', id: number) => {
    const g = byKey.get(key) ?? byKey.set(key, { reason, ids: new Set(), kind }).get(key)!
    g.ids.add(id)
  }
  const nameOrgs = new Map<string, Set<number>>()
  for (const o of orgs) {
    for (const raw of o.names) {
      const n = normName(raw)
      if (n.length < 3) continue
      put(`name:${n}`, `企業名が同じ（${raw.trim()}）`, 'name', o.org_id)
      ;(nameOrgs.get(n) ?? nameOrgs.set(n, new Set()).get(n)!).add(o.org_id)
    }
    for (const t of o.tels) put(`tel:${t}`, '電話番号が同じ', 'tel', o.org_id)
    for (const d of o.domains) put(`dom:${d}`, `メールの@以降が同じ（${d}）`, 'dom', o.org_id)
  }
  // 部分一致：短い名前が、ほかの企業の名前に含まれる
  const names = [...nameOrgs.keys()]
  for (const short of names) {
    if (short.length < MIN_PART) continue
    const hit = new Set<number>(nameOrgs.get(short))
    for (const long of names) if (long !== short && long.includes(short)) nameOrgs.get(long)!.forEach((id) => hit.add(id))
    if (hit.size < 2 || hit.size === nameOrgs.get(short)!.size || hit.size >= TOO_COMMON) continue
    hit.forEach((id) => put(`part:${short}`, `企業名が似ている（「${short}」を含む）`, 'part', id))
  }

  // 同じ顔ぶれの組をまとめる
  const merged = new Map<string, { keys: string[]; reasons: string[]; kinds: Set<string>; ids: number[] }>()
  for (const [key, g] of byKey) {
    if (g.ids.size < 2) continue
    const ids = [...g.ids].sort((a, b) => a - b)
    const sig = ids.join(',')
    const m = merged.get(sig) ?? merged.set(sig, { keys: [], reasons: [], kinds: new Set(), ids }).get(sig)!
    m.keys.push(key); m.kinds.add(g.kind)
    if (!m.reasons.includes(g.reason)) m.reasons.push(g.reason)
  }
  return [...merged.values()].map((m) => {
    const hasName = m.kinds.has('name') || m.kinds.has('part')
    const hasOther = m.kinds.has('tel') || m.kinds.has('dom')
    const strength: 1 | 2 | 3 = hasName && hasOther ? 3 : m.kinds.has('name') || hasOther ? 2 : 1
    return { key: m.keys.sort()[0], strength, reasons: m.reasons, org_ids: m.ids, auto: m.kinds.has('name') && m.kinds.has('dom') }
  }).sort((a, b) => b.strength - a.strength || a.key.localeCompare(b.key))
}

export interface Candidate { org_id: number; strength: 1 | 2 | 3; reasons: string[] }

/** 新しい会員1件に対する、既存の企業の候補（強い順に3つまで） */
export function candidatesFor(c: Customer, orgs: OrgFacts[]): Candidate[] {
  const n = normName(c.comp_name)
  const t = telDigits(c.tel)
  const d = usableDomain(c.email_domain)
  const partHits = n.length >= MIN_PART
    ? orgs.filter((o) => o.names.some((x) => { const y = normName(x); return y !== n && y.length >= MIN_PART && (y.includes(n) || n.includes(y)) }))
    : []
  const out: Candidate[] = []
  for (const o of orgs) {
    const reasons: string[] = []
    const exact = n.length >= 3 && o.names.some((x) => normName(x) === n)
    const part = !exact && partHits.length < TOO_COMMON && partHits.includes(o)
    if (exact) reasons.push('企業名が同じ')
    if (part) reasons.push('企業名が似ている')
    const tel = !!t && o.tels.includes(t)
    const dom = !!d && o.domains.includes(d)
    if (tel) reasons.push('電話番号が同じ')
    if (dom) reasons.push(`メールの@以降が同じ（${d}）`)
    if (!reasons.length) continue
    const strength: 1 | 2 | 3 = (exact || part) && (tel || dom) ? 3 : exact || tel || dom ? 2 : 1
    out.push({ org_id: o.org_id, strength, reasons })
  }
  return out.sort((a, b) => b.strength - a.strength || a.org_id - b.org_id).slice(0, 3)
}

/** 代行かも：配送先に、自分と違う法人名が2件以上ある */
export function looksLikeAgent(c: Pick<Customer, 'comp_name'>, dests: Destination[]): number {
  const own = normName(c.comp_name)
  return dests.filter((d) => isCorpName(d.comp_name) && normName(d.comp_name) !== own && !(own && normName(d.comp_name).includes(own))).length
}
