/**
 * 企業 → 店舗 → 専用ページ（サーバー専用）
 *   設計書: 企業店舗専用ページ_設計書_v0.1_20261213.md
 *
 *   - Bカートの会員・配送先を読む（読むだけ。Bカートには書かない）
 *   - 最初の1回は、今いる会員を全部登録する
 *   - それ以降の新しい会員は「確認待ち」に入れ、人がOKを出したら登録する
 *   - 同じ企業かも・代行かもは候補として出す。企業の統合はしない（平岡に連携）
 */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { loadScope } from '@/lib/dp/scope'
import { bcartAll, type BcartCustomer, type BcartDestination } from '@/lib/dp/bcart'
import { DpError, type DpCtx } from '@/lib/dp/errors'
import { syncCustomers } from '@/lib/dp/sync'
import {
  candidatesFor, emailDomain, looksLikeAgent, normName, planLogin, sameOrgHints, telDigits, usableDomain,
  type Customer, type Destination, type LoginPlan, type OrgFacts, type StorePlan,
} from './match'
import { adoptReps, inheritRep, repForNewLogin, repNames, repOfOrg, repRoot } from './reps'

const now = () => new Date().toISOString()
const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').toLowerCase()
const words = (q: string | undefined) => norm(q).split(/\s+/).filter(Boolean)

type Stmt = { sql: string; params?: unknown[] }
/** 複数行の INSERT を、1文のバインドが100個を超えないように分ける */
function insertMany(head: string, tail: string, rows: unknown[][]): Stmt[] {
  if (!rows.length) return []
  const per = Math.max(1, Math.floor(100 / rows[0].length))
  const out: Stmt[] = []
  for (let i = 0; i < rows.length; i += per) {
    const part = rows.slice(i, i + per)
    out.push({ sql: `${head} VALUES ${part.map((r) => `(${r.map(() => '?').join(',')})`).join(',')} ${tail}`, params: part.flat() })
  }
  return out
}

// =============================================================
// Bカートから読む
// =============================================================
/** 会員と配送先を読み込み、写しを更新する。消えたものには目印を付ける（消さない） */
export async function syncBcart() {
  const scope = await loadScope()
  const customers = (await bcartAll<BcartCustomer>('customers', 'customers')).filter((c) => !scope || scope.has(c.id))
  const dests = (await bcartAll<BcartDestination>('other_addresses', 'other_addresses')).filter((d) => !scope || scope.has(d.customer_id))
  const t = now()
  // 容器ナビで親会員ID（営業担当）が変わった会員を、上書きの前に見つけておく
  const before = new Map((await d1All<{ id: number; parent_name: string | null }>('SELECT id, parent_name FROM dp_bcart_customers')).map((r) => [r.id, r.parent_name ?? '']))
  const parent_changed = customers.filter((c) => before.has(c.id) && before.get(c.id) !== (c.parent_id ?? '')).map((c) => c.id)
  await syncCustomers(customers)

  const [{ n: prevC }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_bcart_customers WHERE gone_at IS NULL')
  const [{ n: prevD }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_bcart_destinations WHERE gone_at IS NULL')
  const stmts: Stmt[] = customers.map((c) => ({
    sql: 'UPDATE dp_bcart_customers SET email_domain = ?, bcart_created_at = ?, gone_at = NULL WHERE id = ?',
    params: [emailDomain(c.email), c.created_at ?? null, c.id],
  }))
  stmts.push(...insertMany(
    'INSERT INTO dp_bcart_destinations (id, customer_id, destination_code, comp_name, department, pref, address, synced_at)',
    'ON CONFLICT (id) DO UPDATE SET customer_id = excluded.customer_id, destination_code = excluded.destination_code, comp_name = excluded.comp_name, department = excluded.department, pref = excluded.pref, address = excluded.address, synced_at = excluded.synced_at, gone_at = NULL',
    dests.map((d) => [d.id, d.customer_id, d.destination_code ?? null, d.comp_name ?? '', d.department ?? null, d.pref ?? null, [d.address1, d.address2].filter(Boolean).join(''), t]),
  ))
  // 読めた件数が前回より大きく減っているときは、取り込みの失敗とみなして「消えた」の目印を付けない
  if (customers.length >= prevC * 0.9) stmts.push({ sql: 'UPDATE dp_bcart_customers SET gone_at = ? WHERE gone_at IS NULL AND synced_at < ?', params: [t, t] })
  if (dests.length >= prevD * 0.9) stmts.push({ sql: 'UPDATE dp_bcart_destinations SET gone_at = ? WHERE gone_at IS NULL AND synced_at < ?', params: [t, t] })
  await d1Batch(stmts)
  return { customers: customers.length, destinations: dests.length, parent_changed }
}

async function loadCustomers(): Promise<Customer[]> {
  return d1All<Customer>('SELECT id, comp_name, department, parent_name, pref, tel, email_domain FROM dp_bcart_customers WHERE gone_at IS NULL ORDER BY id')
}
async function loadDests(): Promise<Map<number, Destination[]>> {
  const rows = await d1All<Destination>('SELECT id, customer_id, comp_name, department, pref FROM dp_bcart_destinations WHERE gone_at IS NULL ORDER BY customer_id, id')
  const m = new Map<number, Destination[]>()
  for (const r of rows) (m.get(r.customer_id) ?? m.set(r.customer_id, []).get(r.customer_id)!).push(r)
  return m
}

// =============================================================
// 最初の登録（今いる会員を全部入れる）
// =============================================================
export async function registerInitial(ctx: DpCtx) {
  const [{ n }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_logins')
  if (n > 0) throw new DpError('最初の登録は済んでいます。新しい会員は「確認待ち」から登録してください')
  const [customers, dests, reps] = await Promise.all([loadCustomers(), loadDests(), repNames()])
  const plans = customers.map((c) => planLogin(c, dests.get(c.id) ?? [], reps))
  const r = await registerPlans(plans, ctx.memberId)
  await markOnce(REPS_ADOPTED)   // 営業担当の会員も、ここで入っている
  return { ...r, reps: await adoptReps(), ...(await refreshHints()) }
}

/** 割り当ての案のとおりに、企業・店舗・ログインを作る。自社の会員は「外す」にする */
async function registerPlans(plans: LoginPlan[], memberId: number | null) {
  const live = plans.filter((p) => !p.test)

  const seeds = new Map<string, { name: string; hq: string | null }>()
  for (const p of live) if (!seeds.has(p.seed_key)) seeds.set(p.seed_key, { name: p.org_name, hq: p.hq_name })
  await d1Batch(insertMany('INSERT INTO dp_orgs (name, hq_name, seed_key)', 'ON CONFLICT (seed_key) DO NOTHING', [...seeds].map(([k, v]) => [v.name, v.hq, k])))
  const orgId = new Map((await d1All<{ id: number; seed_key: string }>('SELECT id, seed_key FROM dp_orgs WHERE seed_key IS NOT NULL')).map((r) => [r.seed_key, r.id]))

  const t = now()
  await d1Batch([
    ...insertMany('INSERT INTO dp_logins (customer_id, org_id, status, confirmed_by, confirmed_at, notified_at)', `ON CONFLICT (customer_id) DO UPDATE SET org_id = excluded.org_id, status = excluded.status, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at WHERE dp_logins.status = 'test'`,
      plans.map((p) => [p.customer_id, p.test ? null : orgId.get(p.seed_key)!, p.test ? 'test' : 'ok', memberId, t, t])),
    ...insertMany('INSERT INTO dp_stores (org_id, customer_id, destination_id, name, pref)', 'ON CONFLICT DO NOTHING',
      live.flatMap((p) => p.stores.map((s) => [orgId.get(p.seed_key)!, p.customer_id, s.destination_id, s.name, s.pref]))),
  ])
  return { logins: plans.length, test: plans.length - live.length, orgs: seeds.size, stores: live.reduce((a, p) => a + p.stores.length, 0) }
}

const REPS_ADOPTED = 'rep_logins_adopted'
/** 1回だけの仕事が済んだ目印 */
async function markOnce(key: string) {
  await d1All('INSERT INTO dp_marks (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', [key, now()])
}
/**
 * 親会員が営業担当の会員は、前は「テスト用」として外していた。実際のお客様なので、1回だけ、企業と店舗に入れ直す。
 * 名前に「テスト」がある会員は外したままにする。このあと人が「テスト用」にした会員には触らない
 */
async function adoptRepLogins() {
  if ((await d1All('SELECT key FROM dp_marks WHERE key = ?', [REPS_ADOPTED])).length) return 0
  const reps = await repNames()
  const rows = (await d1All<Customer>(`SELECT c.id, c.comp_name, c.department, c.parent_name, c.pref, c.tel, c.email_domain FROM dp_logins l JOIN dp_bcart_customers c ON c.id = l.customer_id
     WHERE l.status = 'test' AND c.gone_at IS NULL AND trim(c.parent_name) IN (SELECT name FROM dp_sales_reps)`))
    .filter((c) => !/テスト|test/i.test(`${c.comp_name} ${c.department ?? ''}`.normalize('NFKC')))
  const dests = await loadDests()
  if (rows.length) await registerPlans(rows.map((c) => planLogin(c, dests.get(c.id) ?? [], reps)), null)
  await markOnce(REPS_ADOPTED)
  return rows.length
}

// =============================================================
// 取り込みのあと：新しい会員・増えた配送先を「確認待ち」に入れる
// =============================================================
export async function intake() {
  const t = now()
  const fresh = await d1All<{ id: number }>('SELECT c.id FROM dp_bcart_customers c LEFT JOIN dp_logins l ON l.customer_id = c.id WHERE l.customer_id IS NULL AND c.gone_at IS NULL')
  const newDests = await d1All<{ id: number; customer_id: number; comp_name: string; department: string | null; pref: string | null; org_id: number }>(
    `SELECT d.id, d.customer_id, d.comp_name, d.department, d.pref, l.org_id FROM dp_bcart_destinations d
     JOIN dp_logins l ON l.customer_id = d.customer_id AND l.status = 'ok' AND l.org_id IS NOT NULL
     LEFT JOIN dp_stores s ON s.customer_id = d.customer_id AND s.destination_id = d.id
     WHERE s.id IS NULL AND d.gone_at IS NULL`)
  const plan = (d: (typeof newDests)[number]) => planLogin({ id: d.customer_id, comp_name: '', department: null, parent_name: null, pref: null, tel: null, email_domain: null }, [d], []).stores[0]
  await d1Batch([
    ...insertMany('INSERT INTO dp_logins (customer_id, status)', 'ON CONFLICT (customer_id) DO NOTHING', fresh.map((c) => [c.id, 'pending'])),
    ...insertMany('INSERT INTO dp_stores (org_id, customer_id, destination_id, name, pref, status)', 'ON CONFLICT DO NOTHING',
      newDests.map((d) => [d.org_id, d.customer_id, d.id, plan(d).name, d.pref, 'pending'])),
    // Bカートから消えた配送先・会員の店舗に目印（消さない）
    { sql: `UPDATE dp_stores SET gone_at = ? WHERE gone_at IS NULL AND destination_id IN (SELECT id FROM dp_bcart_destinations WHERE gone_at IS NOT NULL)`, params: [t] },
    { sql: `UPDATE dp_stores SET gone_at = ? WHERE gone_at IS NULL AND destination_id IS NULL AND customer_id IN (SELECT id FROM dp_bcart_customers WHERE gone_at IS NOT NULL)`, params: [t] },
    { sql: `UPDATE dp_stores SET gone_at = NULL WHERE gone_at IS NOT NULL AND destination_id IN (SELECT id FROM dp_bcart_destinations WHERE gone_at IS NULL)` },
  ])
  return { new_logins: fresh.length, new_stores: newDests.length }
}

/** 取り込み → 確認待ちに入れる → 候補を作り直す（定時処理・「今すぐ取り込む」） */
export async function syncAndIntake() {
  const { parent_changed, ...synced } = await syncBcart()
  const [{ n }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_logins')
  if (n === 0) return { ...synced, initial_needed: true }
  const rep_logins = await adoptRepLogins()
  const taken = await intake()
  const hints = await refreshHints()
  const reps = await adoptReps(parent_changed)
  return { ...synced, ...taken, ...hints, rep_logins, reps, initial_needed: false }
}

// =============================================================
// 同じ企業かも・代行かも
// =============================================================
async function orgFacts(): Promise<OrgFacts[]> {
  const rows = await d1All<{ org_id: number; org_name: string; comp_name: string; tel: string | null; email_domain: string | null }>(
    `SELECT l.org_id, o.name org_name, c.comp_name, c.tel, c.email_domain FROM dp_logins l
     JOIN dp_orgs o ON o.id = l.org_id JOIN dp_bcart_customers c ON c.id = l.customer_id WHERE l.status = 'ok'`)
  const m = new Map<number, { names: Set<string>; tels: Set<string>; domains: Set<string> }>()
  for (const r of rows) {
    const f = m.get(r.org_id) ?? m.set(r.org_id, { names: new Set([r.org_name]), tels: new Set(), domains: new Set() }).get(r.org_id)!
    if (r.comp_name) f.names.add(r.comp_name)
    const t = telDigits(r.tel); if (t) f.tels.add(t)
    const d = usableDomain(r.email_domain); if (d) f.domains.add(d)
  }
  return [...m].map(([org_id, f]) => ({ org_id, names: [...f.names], tels: [...f.tels], domains: [...f.domains] }))
}

/** 企業をまとめる：ログインと店舗を1つの企業に寄せる。専用ページ・価格グループには触らない。まとめられた側は行き先を残して空にする */
export async function mergeOrgs(orgIds: number[]) {
  const ids = [...new Set(orgIds)]
  if (ids.length < 2) return null
  const ph = ids.map(() => '?').join(',')
  const sizes = await d1All<{ org_id: number; n: number }>(`SELECT org_id, count(*) n FROM dp_logins WHERE org_id IN (${ph}) GROUP BY org_id`, ids)
  const n = new Map(sizes.map((r) => [r.org_id, r.n]))
  const target = [...ids].sort((a, b) => (n.get(b) ?? 0) - (n.get(a) ?? 0) || a - b)[0]
  const rest = ids.filter((i) => i !== target)
  const rp = rest.map(() => '?').join(',')
  await d1Batch([
    { sql: `UPDATE dp_logins SET org_id = ? WHERE org_id IN (${rp})`, params: [target, ...rest] },
    { sql: `UPDATE dp_stores SET org_id = ? WHERE org_id IN (${rp})`, params: [target, ...rest] },
    { sql: `UPDATE dp_orgs SET merged_into = ?, updated_at = ? WHERE id IN (${rp})`, params: [target, now(), ...rest] },
  ])
  await inheritRep(target, rest)
  return target
}

/** 企業名もメールの@以降も同じ企業は、聞かずにまとめる（人が「別の企業」と答えた組は除く） */
async function autoMerge() {
  let merged = 0
  for (let round = 0; round < 5; round++) {
    const decided = new Set((await d1All<{ key: string }>(`SELECT key FROM dp_org_hints WHERE status = 'different'`)).map((r) => r.key))
    const facts = await orgFacts()
    // メールの@以降が同じ企業のうち、企業名も同じもの（顔ぶれが名前の組とずれていても拾う）
    const autos: Array<{ org_ids: number[] }> = []
    const pairs = new Map<string, number[]>()
    for (const f of facts) for (const d of f.domains) for (const n of new Set(f.names.map(normName))) {
      if (n.length < 2) continue
      const k = `${d}\n${n}`
      ;(pairs.get(k) ?? pairs.set(k, []).get(k)!).push(f.org_id)
    }
    for (const [k, ids] of pairs) if (ids.length > 1 && !decided.has(`dom:${k.split('\n')[0]}`)) autos.push({ org_ids: ids })
    // 親会員の名前でできた企業と、その親会員と同じ名前の企業（例：「オイシーズ」と「オイシーズ株式会社」）は同じ企業
    const parents = await d1All<{ id: number; name: string }>(`SELECT id, name FROM dp_orgs WHERE seed_key LIKE 'p:%' AND merged_into IS NULL`)
    for (const p of parents) {
      const key = normName(p.name)
      const same = facts.filter((f) => f.org_id !== p.id && key.length >= 2 && f.names.some((n) => normName(n) === key)).map((f) => f.org_id)
      if (same.length && !decided.has(`parent:${p.id}`)) autos.unshift({ org_ids: [p.id, ...same] })
    }
    if (!autos.length) break
    const seen = new Set<number>()
    for (const h of autos) {
      if (h.org_ids.some((i) => seen.has(i))) continue   // 重なる組は次の周で
      h.org_ids.forEach((i) => seen.add(i))
      await mergeOrgs(h.org_ids)
      merged += h.org_ids.length - 1
    }
  }
  return merged
}

/** 候補を作り直す。人が答えを出したもの（別の企業・連携済み）は触らない */
export async function refreshHints() {
  const auto_merged = await autoMerge()
  const [facts, customers, dests, orgs] = await Promise.all([
    orgFacts(), loadCustomers(), loadDests(),
    d1All<{ customer_id: number; org_id: number; kind: string }>(`SELECT l.customer_id, l.org_id, o.kind FROM dp_logins l JOIN dp_orgs o ON o.id = l.org_id WHERE l.status = 'ok'`),
  ])
  const same = sameOrgHints(facts).map((h) => ({ key: h.key, kind: 'same', strength: h.strength, reasons: h.reasons, org_ids: h.org_ids }))
  const orgOf = new Map(orgs.map((o) => [o.customer_id, o]))
  const agent = customers.flatMap((c) => {
    const o = orgOf.get(c.id)
    const n = o && o.kind === 'normal' ? looksLikeAgent(c, dests.get(c.id) ?? []) : 0
    return n >= 2 ? [{ key: `agent:${o!.org_id}`, kind: 'agent', strength: 2, reasons: [`配送先に、別の企業の名前が${n}件あります`], org_ids: [o!.org_id] }] : []
  })
  const all = [...same, ...agent]
  const keys = new Set(all.map((h) => h.key))
  const stale = (await d1All<{ id: number; key: string }>(`SELECT id, key FROM dp_org_hints WHERE status = 'open'`)).filter((r) => !keys.has(r.key))
  await d1Batch([
    ...stale.map((r) => ({ sql: 'DELETE FROM dp_org_hints WHERE id = ?', params: [r.id] })),
    ...insertMany('INSERT INTO dp_org_hints (key, kind, strength, reasons, org_ids)',
      `ON CONFLICT (key) DO UPDATE SET strength = excluded.strength, reasons = excluded.reasons, org_ids = excluded.org_ids WHERE dp_org_hints.status = 'open'`,
      all.map((h) => [h.key, h.kind, h.strength, JSON.stringify(h.reasons), JSON.stringify(h.org_ids)])),
  ])
  return { hints_same: same.length, hints_agent: agent.length, auto_merged }
}

// =============================================================
// 見る
// =============================================================
export async function counts() {
  const [r] = await d1All<{ pending_logins: number; pending_stores: number; hints: number; orgs: number; stores: number; logins: number; synced_at: string | null }>(
    `SELECT (SELECT count(*) FROM dp_logins WHERE status IN ('pending', 'hold')) pending_logins,
            (SELECT count(*) FROM dp_stores WHERE status = 'pending') pending_stores,
            (SELECT count(*) FROM dp_org_hints WHERE status = 'open') hints,
            (SELECT count(*) FROM dp_orgs WHERE merged_into IS NULL) orgs,
            (SELECT count(*) FROM dp_stores WHERE status = 'ok' AND gone_at IS NULL) stores,
            (SELECT count(*) FROM dp_logins) logins,
            (SELECT max(synced_at) FROM dp_bcart_destinations) synced_at`)
  return r
}

interface OrgRow { id: number; name: string; kind: 'normal' | 'agent'; hq_name: string | null; note: string | null; parent_id: number | null; is_hq: number; sales_rep: string | null }
const ORG_COLS = 'id, name, kind, hq_name, note, parent_id, is_hq, sales_rep'

/** 発注のしかた（ログインの数から決まる） */
export const patternOf = (kind: string, logins: number) => (kind === 'agent' ? '代わりに発注' : logins >= 2 ? '店舗ごとに発注' : '企業でまとめて発注')

/** 企業の種類：hq = フランチャイズ本部（下に企業がある）／ multi = 店舗が複数の企業 ／ single = 1店舗の企業 */
export type OrgType = 'hq' | 'multi' | 'single'

/**
 * 企業一覧。本部の下の企業は本部の行にまとめる（本部を開くと出る）。
 * q は企業名・本部・店舗名・専用ページ名・会員ID（本部の行は、下の企業の分も探す）。専用ページの多い順
 * rep は営業担当で絞る（'none' = 未入力 / 'na' = 該当なし / 名前）
 */
export async function listOrgs(q?: string, type?: OrgType, flat = false, rep?: string) {
  const [orgs, logins, stores, sheets, pageNames] = await Promise.all([
    d1All<OrgRow>(`SELECT ${ORG_COLS} FROM dp_orgs WHERE merged_into IS NULL`),
    d1All<{ org_id: number; customer_id: number; comp_name: string | null }>(`SELECT l.org_id, l.customer_id, c.comp_name FROM dp_logins l LEFT JOIN dp_bcart_customers c ON c.id = l.customer_id WHERE l.status = 'ok'`),
    d1All<{ org_id: number; name: string; pref: string | null }>(`SELECT org_id, name, pref FROM dp_stores WHERE status = 'ok' AND gone_at IS NULL`),
    d1All<{ org_id: number; sheet_id: number }>(`SELECT DISTINCT l.org_id, ss.sheet_id FROM dp_sheet_stores ss JOIN dp_logins l ON l.customer_id = ss.customer_id AND l.status = 'ok'`),
    d1All<{ org_id: number; name: string; grp: string }>(`SELECT DISTINCT l.org_id, s.name, g.name grp FROM dp_sheet_stores ss JOIN dp_logins l ON l.customer_id = ss.customer_id AND l.status = 'ok' JOIN dp_sheets s ON s.id = ss.sheet_id JOIN dp_companies g ON g.id = s.company_id`),
  ])
  const agg = new Map<number, { logins: number; stores: number; sheets: Set<number>; hay: string[]; sample: string[] }>()
  const of = (id: number) => agg.get(id) ?? agg.set(id, { logins: 0, stores: 0, sheets: new Set(), hay: [], sample: [] }).get(id)!
  logins.forEach((l) => { const a = of(l.org_id); a.logins++; a.hay.push(String(l.customer_id), norm(l.comp_name)) })
  stores.forEach((s) => { const a = of(s.org_id); a.stores++; a.hay.push(norm(s.name)); if (a.sample.length < 3) a.sample.push(s.name) })
  sheets.forEach((p) => { of(p.org_id).sheets.add(p.sheet_id) })
  pageNames.forEach((p) => { of(p.org_id).hay.push(norm(p.name), norm(p.grp)) })

  const byId = new Map(orgs.map((o) => [o.id, o]))
  const kids = new Map<number, OrgRow[]>()
  // flat = 企業を選ぶ部品用。本部にまとめず、1社ずつ出す
  if (!flat) for (const o of orgs) if (o.parent_id && byId.has(o.parent_id)) (kids.get(o.parent_id) ?? kids.set(o.parent_id, []).get(o.parent_id)!).push(o)
  const ws = words(q)
  const all = orgs.filter((o) => flat || !(o.parent_id && byId.has(o.parent_id))).map((o) => {
    const a = of(o.id), children = kids.get(o.id) ?? []
    const isHq = !flat && (!!o.is_hq || children.length > 0)
    const pages = new Set(a.sheets)
    let storeCount = a.stores
    const hay = [norm(o.name), norm(o.hq_name), ...a.hay]
    for (const c of children) { const ca = of(c.id); storeCount += ca.stores; ca.sheets.forEach((i) => pages.add(i)); hay.push(norm(c.name), ...ca.hay) }
    const t: OrgType = isHq ? 'hq' : a.stores >= 2 ? 'multi' : 'single'
    return {
      id: o.id, name: o.name, type: t, members: children.length, stores: storeCount, pages: pages.size, pattern: patternOf(o.kind, a.logins),
      rep: o.parent_id && byId.has(o.parent_id) ? byId.get(o.parent_id)!.sales_rep : o.sales_rep,
      sample: isHq ? children.slice(0, 3).map((c) => c.name) : a.sample, _hay: hay.join(' '),
    }
  })
  const repOk = (v: string | null) => !rep || (rep === 'none' ? v === null : rep === 'na' ? v === '' : v === rep)
  const hit = all.filter((r) => repOk(r.rep) && ws.every((w) => r._hay.includes(w)))
  const tally = { hq: 0, multi: 0, single: 0 }
  hit.forEach((r) => { tally[r.type]++ })
  const rows = hit.filter((r) => !type || r.type === type)
    .sort((a, b) => b.pages - a.pages || b.stores - a.stores || a.name.localeCompare(b.name, 'ja'))
  return { total: rows.length, tally, orgs: rows.slice(0, 300).map(({ _hay, ...r }) => { void _hay; return r }) }
}

interface SheetOfLogin { customer_id: number; sheet_id: number; sheet_name: string; hidden: number; company_id: number; group_name: string; last_applied_at: string | null; updated_at: string; bcart_product_id: number | null }

/** 専用ページを店舗に当てる：そのログインの店舗が1つならその店舗。複数なら店舗名とページ名（ページグループの名前）の一致で当てる */
function assignPages(live: Array<{ id: number; customer_id: number; name: string }>, pages: Array<{ sheet_id: number; name: string; group_name: string; customer_ids: number[] }>) {
  const assigned = new Map<number, number[]>()   // store_id → sheet_ids
  const unassigned = new Set<number>()
  for (const p of pages) {
    let hit = false
    for (const cid of p.customer_ids) {
      const mine = live.filter((s) => s.customer_id === cid)
      const key = normName(p.name), gkey = normName(p.group_name)
      const match = mine.length === 1 ? mine : mine.filter((s) => { const n = normName(s.name); return n.length >= 2 && (key.includes(n) || n.includes(key) || gkey.includes(n) || (gkey.length >= 2 && n.includes(gkey))) })
      for (const s of match) { (assigned.get(s.id) ?? assigned.set(s.id, []).get(s.id)!).push(p.sheet_id); hit = true }
    }
    if (!hit) unassigned.add(p.sheet_id)
  }
  return { assigned, unassigned }
}

/** 企業の中身：ログイン・店舗・専用ページ。専用ページは店舗名で突き合わせて店舗ごとに並べる */
export async function orgDetail(id: number) {
  const [found] = await d1All<OrgRow & { merged_into: number | null }>(`SELECT ${ORG_COLS}, merged_into FROM dp_orgs WHERE id = ?`, [id])
  if (!found) throw new DpError('この企業は見つかりません', 404)
  if (found.merged_into) return orgDetail(found.merged_into)   // まとめた先を出す
  const { merged_into: _m, ...org } = found; void _m
  const [logins, stores, sheets, hints] = await Promise.all([
    d1All<{ customer_id: number; comp_name: string | null; department: string | null; pref: string | null; gone_at: string | null }>(
      `SELECT l.customer_id, c.comp_name, c.department, c.pref, c.gone_at FROM dp_logins l LEFT JOIN dp_bcart_customers c ON c.id = l.customer_id WHERE l.org_id = ? AND l.status = 'ok' ORDER BY l.customer_id`, [id]),
    d1All<{ id: number; customer_id: number; destination_id: number | null; name: string; pref: string | null; status: string; gone_at: string | null }>(
      'SELECT id, customer_id, destination_id, name, pref, status, gone_at FROM dp_stores WHERE org_id = ? ORDER BY name', [id]),
    d1All<SheetOfLogin>(
      `SELECT ss.customer_id, s.id sheet_id, s.name sheet_name, s.hidden, s.company_id, g.name group_name, s.last_applied_at, s.updated_at, s.bcart_product_id
       FROM dp_sheet_stores ss JOIN dp_logins l ON l.customer_id = ss.customer_id AND l.org_id = ? AND l.status = 'ok'
       JOIN dp_sheets s ON s.id = ss.sheet_id JOIN dp_companies g ON g.id = s.company_id ORDER BY s.id`, [id]),
    d1All<{ id: number; kind: string; strength: number; reasons: string; org_ids: string; status: string }>(
      `SELECT id, kind, strength, reasons, org_ids, status FROM dp_org_hints WHERE status IN ('open', 'escalated') AND (',' || trim(org_ids, '[]') || ',') LIKE ?`, [`%,${id},%`]),
  ])
  // そのページを見られる会員が、全員いなくなったら「無効」（業務ポータルの中だけの目印。Bカートには書かない）
  const gone = new Set(logins.filter((l) => l.gone_at).map((l) => l.customer_id))
  const pageMap = new Map<number, { sheet_id: number; name: string; group_id: number; group_name: string; hidden: boolean; applied: boolean; customer_ids: number[] }>()
  for (const s of sheets) {
    const p = pageMap.get(s.sheet_id) ?? pageMap.set(s.sheet_id, { sheet_id: s.sheet_id, name: s.sheet_name, group_id: s.company_id, group_name: s.group_name, hidden: !!s.hidden, applied: !!s.bcart_product_id, customer_ids: [] }).get(s.sheet_id)!
    p.customer_ids.push(s.customer_id)
  }
  const pages = [...pageMap.values()].map((p) => ({ ...p, disabled: p.customer_ids.every((c) => gone.has(c)) }))

  const { assigned, unassigned } = assignPages(stores.filter((s) => s.status === 'ok'), pages)
  const live = stores.filter((s) => s.status === 'ok')
  const storesOf = (cid: number) => live.filter((s) => s.customer_id === cid)
  const uniq = (a: number[]) => [...new Set(a)]

  // 本部なら、下の企業（加盟企業）と、その店舗数・専用ページ
  const [parent] = org.parent_id ? await d1All<{ id: number; name: string }>('SELECT id, name FROM dp_orgs WHERE id = ? AND merged_into IS NULL', [org.parent_id]) : []
  const kidRows = await d1All<{ id: number; name: string }>('SELECT id, name FROM dp_orgs WHERE parent_id = ? AND merged_into IS NULL ORDER BY name', [id])
  const [kidStores, kidSheets] = kidRows.length ? await Promise.all([
    d1All<{ id: number; org_id: number; customer_id: number; name: string; pref: string | null }>(`SELECT s.id, s.org_id, s.customer_id, s.name, s.pref FROM dp_stores s JOIN dp_orgs o ON o.id = s.org_id WHERE o.parent_id = ? AND o.merged_into IS NULL AND s.status = 'ok' AND s.gone_at IS NULL ORDER BY s.name`, [id]),
    d1All<SheetOfLogin & { org_id: number; gone_at: string | null }>(
      `SELECT l.org_id, c.gone_at, ss.customer_id, s.id sheet_id, s.name sheet_name, s.hidden, s.company_id, g.name group_name, s.last_applied_at, s.updated_at, s.bcart_product_id
       FROM dp_logins l JOIN dp_orgs o ON o.id = l.org_id AND o.parent_id = ? AND o.merged_into IS NULL
       JOIN dp_sheet_stores ss ON ss.customer_id = l.customer_id LEFT JOIN dp_bcart_customers c ON c.id = l.customer_id
       JOIN dp_sheets s ON s.id = ss.sheet_id JOIN dp_companies g ON g.id = s.company_id WHERE l.status = 'ok' ORDER BY s.id`, [id]),
  ]) : [[], []]
  type KidPage = { sheet_id: number; name: string; group_id: number; group_name: string; hidden: boolean; applied: boolean; disabled: boolean; customer_ids: number[] }
  const kidPages = new Map<number, Map<number, KidPage>>()
  for (const s of kidSheets) {
    const m = kidPages.get(s.org_id) ?? kidPages.set(s.org_id, new Map()).get(s.org_id)!
    const p = m.get(s.sheet_id) ?? m.set(s.sheet_id, { sheet_id: s.sheet_id, name: s.sheet_name, group_id: s.company_id, group_name: s.group_name, hidden: !!s.hidden, applied: !!s.bcart_product_id, disabled: true, customer_ids: [] }).get(s.sheet_id)!
    p.customer_ids.push(s.customer_id)
    if (!s.gone_at) p.disabled = false
  }
  // 下の企業も、店舗ごとに専用ページを当てる（本部 → 企業 → 店舗 → 専用ページ）
  const children = kidRows.map((k) => {
    const st = kidStores.filter((x) => x.org_id === k.id)
    const pg = [...(kidPages.get(k.id)?.values() ?? [])]
    const a = assignPages(st, pg)
    const strip = ({ customer_ids: _c, ...p }: KidPage) => { void _c; return p }
    const byId = new Map(pg.map((p) => [p.sheet_id, p]))
    return {
      id: k.id, name: k.name, page_count: pg.length,
      stores: st.map((x) => ({ id: x.id, name: x.name, pref: x.pref, customer_id: x.customer_id, pages: uniq(a.assigned.get(x.id) ?? []).map((i) => strip(byId.get(i)!)) })),
      unassigned: [...a.unassigned].map((i) => strip(byId.get(i)!)),
      groups: [...new Map(pg.map((p) => [p.group_id, p.group_name])).entries()].map(([gid, name]) => ({ id: gid, name })),
    }
  })
  const isHq = !!org.is_hq || children.length > 0
  const liveStores = stores.filter((s) => s.status === 'ok' && !s.gone_at).length
  const type: OrgType = isHq ? 'hq' : liveStores >= 2 ? 'multi' : 'single'
  return {
    org: { ...org, pattern: patternOf(org.kind, logins.length), type },
    parent: parent ?? null,
    sales: await repOfOrg(id),
    children,
    logins: logins.map((l) => ({ ...l, gone: !!l.gone_at, store_count: storesOf(l.customer_id).length, page_count: pages.filter((p) => p.customer_ids.includes(l.customer_id)).length })),
    stores: stores.map((s) => ({ ...s, gone: !!s.gone_at, sheet_ids: uniq(assigned.get(s.id) ?? []) })),
    pages,
    unassigned_sheet_ids: [...unassigned],
    hints: hints.map((h) => ({ id: h.id, kind: h.kind, strength: h.strength, status: h.status, reasons: JSON.parse(h.reasons) as string[], org_ids: JSON.parse(h.org_ids) as number[] })),
  }
}

/** その会員（ログイン）の置き場所：本部 → 企業、と、その会員で発注する店舗の名前 */
export async function placeOfLogin(customerId: number) {
  const [o] = await d1All<{ id: number; name: string; parent_id: number | null; parent_name: string | null }>(
    `SELECT o.id, o.name, p.id parent_id, p.name parent_name FROM dp_logins l JOIN dp_orgs o ON o.id = l.org_id
     LEFT JOIN dp_orgs p ON p.id = o.parent_id AND p.merged_into IS NULL WHERE l.customer_id = ? AND l.status = 'ok'`, [customerId])
  if (!o) return null
  const stores = await d1All<{ name: string }>(`SELECT name FROM dp_stores WHERE customer_id = ? AND status = 'ok' AND gone_at IS NULL ORDER BY name`, [customerId])
  return { org: { id: o.id, name: o.name }, parent: o.parent_id ? { id: o.parent_id, name: o.parent_name ?? '' } : null, stores: stores.map((x) => x.name) }
}

/**
 * ページグループの置き場所：会員がみな同じ企業なら 本部 → 企業、企業は違うが同じ本部なら 本部だけ。
 * ばらばら・未整理なら null（パンくずは一覧に戻す）
 */
export async function placeOfGroup(companyId: number) {
  const rows = await d1All<{ id: number; name: string; parent_id: number | null; parent_name: string | null }>(
    `SELECT DISTINCT o.id, o.name, p.id parent_id, p.name parent_name FROM dp_company_stores cs
     JOIN dp_logins l ON l.customer_id = cs.customer_id AND l.status = 'ok' JOIN dp_orgs o ON o.id = l.org_id
     LEFT JOIN dp_orgs p ON p.id = o.parent_id AND p.merged_into IS NULL WHERE cs.company_id = ?`, [companyId])
  if (!rows.length) return null
  const parent = rows[0].parent_id ? { id: rows[0].parent_id, name: rows[0].parent_name ?? '' } : null
  if (rows.length === 1) return { org: { id: rows[0].id, name: rows[0].name }, parent }
  return parent && rows.every((r) => r.parent_id === parent.id) ? { org: null, parent } : null
}

/** 店舗一覧。q は店舗名・都道府県・企業名・会員ID */
export async function listStores(q?: string) {
  const rows = await d1All<{ id: number; name: string; pref: string | null; customer_id: number; destination_id: number | null; org_id: number; org_name: string; gone_at: string | null }>(
    `SELECT s.id, s.name, s.pref, s.customer_id, s.destination_id, s.org_id, o.name org_name, s.gone_at FROM dp_stores s JOIN dp_orgs o ON o.id = s.org_id WHERE s.status = 'ok'`)
  const pages = new Map<number, { n: number; hay: string }>()
  for (const r of await d1All<{ customer_id: number; name: string; grp: string }>('SELECT ss.customer_id, s.name, g.name grp FROM dp_sheet_stores ss JOIN dp_sheets s ON s.id = ss.sheet_id JOIN dp_companies g ON g.id = s.company_id')) {
    const p = pages.get(r.customer_id) ?? pages.set(r.customer_id, { n: 0, hay: '' }).get(r.customer_id)!
    p.n++; p.hay += ` ${norm(r.name)} ${norm(r.grp)}`
  }
  const ws = words(q)
  const hit = rows.filter((r) => { const hay = `${norm(r.name)} ${norm(r.pref)} ${norm(r.org_name)} ${r.customer_id}${pages.get(r.customer_id)?.hay ?? ''}`; return ws.every((w) => hay.includes(w)) })
    .map((r) => ({ ...r, gone: !!r.gone_at, login_pages: pages.get(r.customer_id)?.n ?? 0 }))
    .sort((a, b) => Number(a.gone) - Number(b.gone) || b.login_pages - a.login_pages || a.name.localeCompare(b.name, 'ja'))
  return { total: hit.length, stores: hit.slice(0, 300) }
}

// =============================================================
// 確認待ち
// =============================================================
/** 確認待ち：新しい会員（割り当ての案つき）・増えた配送先・同じ企業かも・代行かも */
export async function inbox() {
  const [reps, pending, facts, dests, orgNames, pendingStores, hints] = await Promise.all([
    repNames(),
    d1All<Customer & { status: string; bcart_created_at: string | null }>(
      `SELECT c.id, c.comp_name, c.department, c.parent_name, c.pref, c.tel, c.email_domain, c.bcart_created_at, l.status FROM dp_logins l
       JOIN dp_bcart_customers c ON c.id = l.customer_id WHERE l.status IN ('pending', 'hold') ORDER BY l.status DESC, c.id DESC`),
    orgFacts(), loadDests(),
    // rep は、その企業（本部があれば本部）の営業担当
    d1All<{ id: number; name: string; seed_key: string | null; rep: string | null; is_hq: number; merged_into: number | null }>(
      `SELECT o.id, o.name, o.seed_key, CASE WHEN p.id IS NULL THEN o.sales_rep ELSE p.sales_rep END rep, o.is_hq, o.merged_into FROM dp_orgs o LEFT JOIN dp_orgs p ON p.id = o.parent_id AND p.merged_into IS NULL`),
    d1All<{ id: number; name: string; pref: string | null; customer_id: number; org_id: number; org_name: string }>(
      `SELECT s.id, s.name, s.pref, s.customer_id, s.org_id, o.name org_name FROM dp_stores s JOIN dp_orgs o ON o.id = s.org_id WHERE s.status = 'pending' ORDER BY s.id DESC`),
    d1All<{ id: number; kind: string; strength: number; reasons: string; org_ids: string; status: string; note: string | null }>(
      `SELECT id, kind, strength, reasons, org_ids, status, note FROM dp_org_hints WHERE status IN ('open', 'escalated') ORDER BY status DESC, strength DESC, id LIMIT 400`),
  ])
  const nameOf = new Map(orgNames.map((o) => [o.id, o.name]))
  const repOf = new Map(orgNames.map((o) => [o.id, o.rep]))
  const hqRep = new Map(orgNames.filter((o) => o.is_hq && !o.merged_into).map((o) => [o.name, o.rep]))
  const bySeed = new Map(orgNames.filter((o) => o.seed_key).map((o) => [o.seed_key!, o]))
  const logins = pending.map((c) => {
    const plan = planLogin(c, dests.get(c.id) ?? [], reps)
    const parentOrg = plan.seed_key.startsWith('p:') ? bySeed.get(plan.seed_key) : undefined
    const cands = candidatesFor(c, facts).map((x) => ({ ...x, name: nameOf.get(x.org_id) ?? '', rep: repOf.get(x.org_id) ?? null }))
    // 案：テスト用 → 外す / 親会員の企業がある → そこに追加 / 強い候補がある → そこに追加 / それ以外 → 新しい企業
    const join = parentOrg ? { org_id: parentOrg.id, name: parentOrg.name, reasons: ['親会員が同じ'] }
      : cands[0]?.strength === 3 ? { org_id: cands[0].org_id, name: cands[0].name, reasons: cands[0].reasons } : null
    return {
      customer_id: c.id, comp_name: c.comp_name, department: c.department, pref: c.pref, parent_name: c.parent_name, status: c.status, registered_at: c.bcart_created_at,
      proposal: { action: plan.test ? 'test' as const : join ? 'join' as const : 'new' as const, org_id: join?.org_id ?? null, org_name: join?.name ?? plan.org_name, hq_name: plan.hq_name, reasons: join?.reasons ?? [], stores: plan.stores,
        /** 容器ナビの親会員IDの欄に入っていた担当／追加先の企業の担当／新しい企業の本部の担当（決まっていなければ null） */
        sales_rep: plan.sales_rep, join_rep: join ? repOf.get(join.org_id) ?? null : null, hq_rep: plan.hq_name ? hqRep.get(plan.hq_name) ?? null : null },
      candidates: cands,
    }
  })
  return {
    reps, logins, stores: pendingStores,
    hints: hints.map((h) => {
      const ids = JSON.parse(h.org_ids) as number[]
      return { id: h.id, kind: h.kind, strength: h.strength, status: h.status, note: h.note, reasons: JSON.parse(h.reasons) as string[], orgs: ids.map((i) => ({ id: i, name: nameOf.get(i) ?? `企業 ${i}` })) }
    }),
  }
}

/** 新しい会員にOKを出す：既存の企業に追加（org_id）か、新しい企業（org_name）。test で外す、hold で保留 */
export async function decideLogin(ctx: DpCtx, input: { customer_id: number; action: 'ok' | 'test' | 'hold'; org_id?: number | null; org_name?: string | null; hq_name?: string | null; stores?: StorePlan[]; sales_rep?: string | null }) {
  const [login] = await d1All<{ status: string }>('SELECT status FROM dp_logins WHERE customer_id = ?', [input.customer_id])
  if (!login) throw new DpError('この会員は見つかりません', 404)
  if (login.status === 'ok') throw new DpError('この会員は登録済みです')
  const t = now()
  if (input.action !== 'ok') {
    await d1Batch([{ sql: 'UPDATE dp_logins SET status = ?, confirmed_by = ?, confirmed_at = ? WHERE customer_id = ?', params: [input.action, ctx.memberId, t, input.customer_id] }])
    return { ok: true }
  }
  let orgId = input.org_id ?? null
  // 営業担当は必ず入れる。もう決まっている企業・本部に入れるときは、その担当になる
  const decided = orgId ? (await repRoot(orgId)).sales_rep
    : input.hq_name?.trim() ? (await d1All<{ sales_rep: string | null }>('SELECT sales_rep FROM dp_orgs WHERE name = ? AND merged_into IS NULL AND parent_id IS NULL ORDER BY is_hq DESC, id LIMIT 1', [input.hq_name.trim()]))[0]?.sales_rep ?? null : null
  if (decided === null && input.sales_rep == null) throw new DpError('営業担当を選んでください。いないときは「該当なし」を選びます')
  if (input.sales_rep && !(await repNames()).includes(input.sales_rep)) throw new DpError(`営業担当「${input.sales_rep}」は一覧にありません`)
  if (orgId) {
    if (!(await d1All('SELECT id FROM dp_orgs WHERE id = ?', [orgId])).length) throw new DpError('追加先の企業が見つかりません', 404)
  } else {
    const name = input.org_name?.trim()
    if (!name) throw new DpError('企業名を入れてください')
    const seed = `c:${input.customer_id}`
    await d1Batch([{ sql: 'INSERT INTO dp_orgs (name, hq_name, seed_key) VALUES (?, ?, ?) ON CONFLICT (seed_key) DO UPDATE SET name = excluded.name, hq_name = excluded.hq_name', params: [name, input.hq_name?.trim() || null, seed] }])
    orgId = (await d1All<{ id: number }>('SELECT id FROM dp_orgs WHERE seed_key = ?', [seed]))[0].id
    if (input.hq_name?.trim()) await setParent(ctx, orgId, { name: input.hq_name.trim() }).catch(() => {})   // 本部名が付いていたら、その本部の下に入れる
  }
  const stores = (input.stores ?? []).filter((s) => s.name.trim())
  if (!stores.length) throw new DpError('店舗を1つ以上入れてください')
  await d1Batch([
    { sql: `UPDATE dp_logins SET org_id = ?, status = 'ok', confirmed_by = ?, confirmed_at = ? WHERE customer_id = ?`, params: [orgId, ctx.memberId, t, input.customer_id] },
    ...insertMany('INSERT INTO dp_stores (org_id, customer_id, destination_id, name, pref, name_locked)',
      `ON CONFLICT DO UPDATE SET org_id = excluded.org_id, name = excluded.name, status = 'ok'`,
      stores.map((s) => [orgId, input.customer_id, s.destination_id ?? null, s.name.trim(), s.pref ?? null, 1])),
  ])
  const rep = await repForNewLogin(ctx, orgId, input.customer_id, input.sales_rep)
  await refreshHints()
  return { ok: true, org_id: orgId, rep: rep?.rep ?? null, message: rep?.message ?? '' }
}

/** 増えた配送先（確認待ちの店舗）にOKを出す */
export async function decideStore(_ctx: DpCtx, input: { store_id: number; name?: string | null }) {
  const name = input.name?.trim()
  await d1Batch([{ sql: `UPDATE dp_stores SET status = 'ok', name = coalesce(?, name), name_locked = CASE WHEN ? IS NULL THEN name_locked ELSE 1 END, updated_at = ? WHERE id = ? AND status = 'pending'`, params: [name || null, name || null, now(), input.store_id] }])
  return { ok: true }
}

/** 候補への答え：different = 別の企業 / escalate = 平岡に連携（統合は手動） / agent = 代行にする / not_agent = 代行ではない */
export async function decideHint(ctx: DpCtx, input: { hint_id: number; answer: 'different' | 'escalate' | 'agent' | 'not_agent'; note?: string | null }) {
  const [h] = await d1All<{ id: number; kind: string; org_ids: string }>('SELECT id, kind, org_ids FROM dp_org_hints WHERE id = ?', [input.hint_id])
  if (!h) throw new DpError('この候補は見つかりません', 404)
  const t = now()
  const status = input.answer === 'escalate' ? 'escalated' : input.answer === 'agent' ? 'done' : 'different'
  const stmts: Stmt[] = [{ sql: 'UPDATE dp_org_hints SET status = ?, note = ?, decided_by = ?, decided_at = ? WHERE id = ?', params: [status, input.note?.trim() || null, ctx.memberId, t, h.id] }]
  if (input.answer === 'agent') {
    if (h.kind !== 'agent') throw new DpError('この候補は代行の候補ではありません')
    stmts.push({ sql: `UPDATE dp_orgs SET kind = 'agent', updated_at = ? WHERE id = ?`, params: [t, (JSON.parse(h.org_ids) as number[])[0]] })
  }
  await d1Batch(stmts)
  return { ok: true, status }
}

export async function updateOrg(_ctx: DpCtx, id: number, patch: { name?: string; kind?: 'normal' | 'agent'; note?: string | null; hq_name?: string | null }) {
  const sets: string[] = []; const params: unknown[] = []
  if (patch.name !== undefined) { if (!patch.name.trim()) throw new DpError('企業名を入れてください'); sets.push('name = ?'); params.push(patch.name.trim()) }
  if (patch.kind !== undefined) { sets.push('kind = ?'); params.push(patch.kind) }
  if (patch.note !== undefined) { sets.push('note = ?'); params.push(patch.note?.trim() || null) }
  if (patch.hq_name !== undefined) { sets.push('hq_name = ?'); params.push(patch.hq_name?.trim() || null) }
  if (!sets.length) return { ok: true }
  await d1Batch([{ sql: `UPDATE dp_orgs SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, params: [...params, now(), id] }])
  return { ok: true }
}

// =============================================================
// 本部（フランチャイズ本部）→ 企業
// =============================================================
/** 名前から本部を探す。なければ作る */
async function ensureHq(name: string): Promise<number> {
  const n = name.trim()
  if (!n) throw new DpError('本部の名前を入れてください')
  const [hit] = await d1All<{ id: number }>('SELECT id FROM dp_orgs WHERE name = ? AND merged_into IS NULL AND parent_id IS NULL ORDER BY is_hq DESC, id LIMIT 1', [n])
  if (hit) {
    await d1Batch([{ sql: 'UPDATE dp_orgs SET is_hq = 1 WHERE id = ?', params: [hit.id] }])
    return hit.id
  }
  await d1Batch([{ sql: `INSERT INTO dp_orgs (name, seed_key, is_hq) VALUES (?, ?, 1) ON CONFLICT (seed_key) DO UPDATE SET is_hq = 1`, params: [n, `hq:${n}`] }])
  return (await d1All<{ id: number }>('SELECT id FROM dp_orgs WHERE seed_key = ?', [`hq:${n}`]))[0].id
}

/** 企業を本部の下に入れる（id か、本部の名前）。null で本部から外す。本部の下に本部は置かない */
export async function setParent(_ctx: DpCtx, orgId: number, to: { id?: number | null; name?: string | null } | null) {
  const [org] = await d1All<{ id: number; name: string }>('SELECT id, name FROM dp_orgs WHERE id = ? AND merged_into IS NULL', [orgId])
  if (!org) throw new DpError('この企業は見つかりません', 404)
  if (!to || (!to.id && !to.name?.trim())) {
    await d1Batch([{ sql: 'UPDATE dp_orgs SET parent_id = NULL, hq_name = NULL, updated_at = ? WHERE id = ?', params: [now(), orgId] }])
    return { ok: true }
  }
  if ((await d1All('SELECT id FROM dp_orgs WHERE parent_id = ? AND merged_into IS NULL LIMIT 1', [orgId])).length) throw new DpError('この企業は本部です（下に企業があります）。本部を別の本部の下には入れられません')
  const parentId = to.id ?? await ensureHq(to.name!)
  if (parentId === orgId) throw new DpError('自分自身を本部にはできません')
  const [parent] = await d1All<{ id: number; name: string; parent_id: number | null }>('SELECT id, name, parent_id FROM dp_orgs WHERE id = ? AND merged_into IS NULL', [parentId])
  if (!parent) throw new DpError('本部が見つかりません', 404)
  if (parent.parent_id) throw new DpError('その企業は別の本部の下にあります。本部にはできません')
  await d1Batch([
    { sql: 'UPDATE dp_orgs SET is_hq = 1 WHERE id = ?', params: [parentId] },
    { sql: 'UPDATE dp_orgs SET parent_id = ?, hq_name = ?, updated_at = ? WHERE id = ?', params: [parentId, parent.name, now(), orgId] },
  ])
  await inheritRep(parentId, [orgId])
  return { ok: true, parent_id: parentId }
}

/** ページグループごとに、見せている会員の企業（まとめた先・本部の有無つき） */
async function groupOrgs() {
  const rows = await d1All<{ group_id: number; group_name: string; org_id: number; org_name: string; parent_id: number | null; is_hq: number }>(
    `SELECT DISTINCT g.id group_id, g.name group_name, o.id org_id, o.name org_name, o.parent_id, o.is_hq
     FROM dp_companies g JOIN dp_company_stores cs ON cs.company_id = g.id
     JOIN dp_logins l ON l.customer_id = cs.customer_id AND l.status = 'ok'
     JOIN dp_orgs o ON o.id = l.org_id AND o.merged_into IS NULL
     WHERE g.hq_dismissed = 0`)
  const m = new Map<number, { group_id: number; group_name: string; orgs: typeof rows }>()
  for (const r of rows) (m.get(r.group_id) ?? m.set(r.group_id, { group_id: r.group_id, group_name: r.group_name, orgs: [] }).get(r.group_id)!).orgs.push(r)
  return [...m.values()]
}

/** 1つのページグループから、本部の案を作る：すでに本部のある企業が混ざっていればその本部に追加、なければページグループ名で新しい本部 */
function planHq(g: Awaited<ReturnType<typeof groupOrgs>>[number], names: Map<number, string>) {
  if (g.orgs.length < 2) return null
  const votes = new Map<number, number>()
  for (const o of g.orgs) { const p = o.is_hq ? o.org_id : o.parent_id; if (p) votes.set(p, (votes.get(p) ?? 0) + 1) }
  const top = [...votes].sort((a, b) => b[1] - a[1])[0]
  const free = g.orgs.filter((o) => !o.parent_id && !o.is_hq)
  if (top ? free.length < 1 : free.length < 2) return null
  return {
    group_id: g.group_id, group_name: g.group_name, total: g.orgs.length,
    target: top ? { id: top[0], name: names.get(top[0]) ?? '' } : null,
    orgs: free.map((o) => ({ id: o.org_id, name: o.org_name })),
  }
}

/** 本部の一覧と、本部の候補（同じ専用ページを、複数の企業に見せている → 同じフランチャイズかも） */
export async function hqOverview() {
  const [hqs, groups] = await Promise.all([
    d1All<{ id: number; name: string }>('SELECT id, name FROM dp_orgs WHERE is_hq = 1 AND merged_into IS NULL ORDER BY name'),
    groupOrgs(),
  ])
  const names = new Map(hqs.map((h) => [h.id, h.name]))
  const candidates = groups.map((g) => planHq(g, names)).filter((c) => !!c).map((c) => ({ ...c!, count: c!.orgs.length, sample: c!.orgs.slice(0, 4).map((o) => o.name), orgs: undefined }))
    .sort((a, b) => b.count - a.count)
  return { hqs, candidates }
}

/** 本部の候補への答え：apply = 本部の下にまとめる（name で新しい本部、parent_id で今ある本部）／ dismiss = フランチャイズではない */
export async function decideHq(ctx: DpCtx, input: { group_id: number; action: 'apply' | 'dismiss'; name?: string | null; parent_id?: number | null }) {
  const done: Stmt = { sql: 'UPDATE dp_companies SET hq_dismissed = 1 WHERE id = ?', params: [input.group_id] }
  if (input.action === 'dismiss') { await d1Batch([done]); return { ok: true, moved: 0 } }
  const g = (await groupOrgs()).find((x) => x.group_id === input.group_id)
  const hqs = await d1All<{ id: number; name: string }>('SELECT id, name FROM dp_orgs WHERE is_hq = 1 AND merged_into IS NULL')
  const plan = g && planHq(g, new Map(hqs.map((h) => [h.id, h.name])))
  if (!plan) throw new DpError('この候補は、もうまとめる企業がありません')
  // 新しい本部の名前と同じ名前の企業が中にあれば、その企業を本部にする（本部そのものの登録）
  const name = input.name?.trim() || plan.group_name
  const self = input.parent_id || plan.target ? null : plan.orgs.find((o) => normName(o.name) === normName(name))
  const parentId = input.parent_id ?? plan.target?.id ?? self?.id ?? await ensureHq(name)
  const [parent] = await d1All<{ id: number; name: string; parent_id: number | null }>('SELECT id, name, parent_id FROM dp_orgs WHERE id = ? AND merged_into IS NULL', [parentId])
  if (!parent || parent.parent_id) throw new DpError('本部が見つかりません', 404)
  const ids = plan.orgs.map((o) => o.id).filter((i) => i !== parentId)
  const t = now()
  const stmts: Stmt[] = [{ sql: 'UPDATE dp_orgs SET is_hq = 1 WHERE id = ?', params: [parentId] }]
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80)
    stmts.push({ sql: `UPDATE dp_orgs SET parent_id = ?, hq_name = ?, updated_at = ? WHERE parent_id IS NULL AND is_hq = 0 AND id IN (${part.map(() => '?').join(',')})`, params: [parentId, parent.name, t, ...part] })
  }
  await d1Batch([...stmts, done])
  await inheritRep(parentId, ids)
  void ctx
  return { ok: true, moved: ids.length, parent_id: parentId }
}

export async function renameStore(_ctx: DpCtx, id: number, name: string) {
  if (!name.trim()) throw new DpError('店舗名を入れてください')
  await d1Batch([{ sql: 'UPDATE dp_stores SET name = ?, name_locked = 1, updated_at = ? WHERE id = ?', params: [name.trim(), now(), id] }])
  return { ok: true }
}

/** まだ知らせていない確認待ちの会員（メール通知用）。呼ぶと「知らせた」ことにする */
export async function takeUnnotified() {
  const rows = await d1All<{ id: number; comp_name: string; pref: string | null }>(
    `SELECT c.id, c.comp_name, c.pref FROM dp_logins l JOIN dp_bcart_customers c ON c.id = l.customer_id WHERE l.status = 'pending' AND l.notified_at IS NULL ORDER BY c.id`)
  if (rows.length) await d1Batch([{ sql: `UPDATE dp_logins SET notified_at = ? WHERE status = 'pending' AND notified_at IS NULL`, params: [now()] }])
  return rows
}

/**
 * ページグループが、どの企業のものか。
 * 覚えていなければ、見せている会員のいちばん多い企業を覚える。見せる会員が0件になっても、企業は残る
 */
export async function groupOrg(companyId: number): Promise<{ id: number; name: string } | null> {
  const [g] = await d1All<{ org_id: number | null }>('SELECT org_id FROM dp_companies WHERE id = ?', [companyId])
  if (!g) throw new DpError('この専用ページは見つかりません', 404)
  let orgId = g.org_id
  if (!orgId) {
    const [top] = await d1All<{ org_id: number }>(
      `SELECT l.org_id FROM dp_company_stores cs JOIN dp_logins l ON l.customer_id = cs.customer_id AND l.status = 'ok' AND l.org_id IS NOT NULL
       WHERE cs.company_id = ? GROUP BY l.org_id ORDER BY count(*) DESC, l.org_id LIMIT 1`, [companyId])
    if (!top) return null
    orgId = top.org_id
    await d1Batch([{ sql: 'UPDATE dp_companies SET org_id = ? WHERE id = ? AND org_id IS NULL', params: [orgId, companyId] }])
  }
  const [o] = await d1All<{ id: number; name: string; merged_into: number | null }>('SELECT id, name, merged_into FROM dp_orgs WHERE id = ?', [orgId])
  if (o?.merged_into) {   // まとめられた企業なら、まとめた先に付け替える
    await d1Batch([{ sql: 'UPDATE dp_companies SET org_id = ? WHERE id = ?', params: [o.merged_into, companyId] }])
    const [t] = await d1All<{ id: number; name: string }>('SELECT id, name FROM dp_orgs WHERE id = ?', [o.merged_into])
    return t ?? null
  }
  return o ? { id: o.id, name: o.name } : null
}

/** ページグループの企業を決める・変える */
export async function setGroupOrg(_ctx: DpCtx, companyId: number, orgId: number) {
  if (!(await d1All('SELECT id FROM dp_orgs WHERE id = ? AND merged_into IS NULL', [orgId])).length) throw new DpError('この企業は見つかりません', 404)
  await d1Batch([{ sql: 'UPDATE dp_companies SET org_id = ? WHERE id = ?', params: [orgId, companyId] }])
  return relatedOfGroup(companyId)
}

/** ページグループの企業と、企業の会員・店舗。見せている会員には shown が付く */
export async function relatedOfGroup(companyId: number) {
  const org = await groupOrg(companyId)
  const shown = (await d1All<{ customer_id: number }>('SELECT customer_id FROM dp_company_stores WHERE company_id = ?', [companyId])).map((r) => r.customer_id)
  const { orgs } = await relatedOf(shown, org ? [org.id] : [])
  const set = new Set(shown)
  return {
    org,
    orgs: orgs.sort((a, b) => Number(b.id === org?.id) - Number(a.id === org?.id))
      .map((o) => ({ ...o, members: o.members.map((m) => ({ ...m, shown: set.has(m.customer_id) })) })),
  }
}

/** その会員たちの企業（と、指定した企業）と、企業にぶら下がる会員・店舗 */
export async function relatedOf(customerIds: number[], orgIds: number[] = []) {
  const ids = customerIds.slice(0, 80)
  if (!ids.length && !orgIds.length) return { orgs: [] }
  const sub = [
    ...(ids.length ? [`SELECT org_id FROM dp_logins WHERE status = 'ok' AND customer_id IN (${ids.map(() => '?').join(',')})`] : []),
    ...orgIds.map((o) => `SELECT ${Number(o)}`),
  ].join(' UNION ')
  const [members, stores] = await Promise.all([
    d1All<{ customer_id: number; org_id: number; org_name: string; comp_name: string | null; department: string | null; pref: string | null; gone_at: string | null }>(
      `SELECT l.customer_id, l.org_id, o.name org_name, c.comp_name, c.department, c.pref, c.gone_at FROM dp_logins l
       JOIN dp_orgs o ON o.id = l.org_id JOIN dp_bcart_customers c ON c.id = l.customer_id
       WHERE l.status = 'ok' AND l.org_id IN (${sub}) ORDER BY l.customer_id LIMIT 500`, ids),
    d1All<{ customer_id: number; name: string }>(`SELECT customer_id, name FROM dp_stores WHERE status = 'ok' AND gone_at IS NULL AND org_id IN (${sub}) ORDER BY name`, ids),
  ])
  const storesOf = new Map<number, string[]>()
  for (const st of stores) (storesOf.get(st.customer_id) ?? storesOf.set(st.customer_id, []).get(st.customer_id)!).push(st.name)
  const orgs = new Map<number, { id: number; name: string; members: Array<{ customer_id: number; name: string; pref: string | null; gone: boolean; stores: string[] }> }>()
  for (const m of members) {
    const o = orgs.get(m.org_id) ?? orgs.set(m.org_id, { id: m.org_id, name: m.org_name, members: [] }).get(m.org_id)!
    o.members.push({ customer_id: m.customer_id, name: [m.comp_name, m.department].filter(Boolean).join(' ') || `会員 ${m.customer_id}`, pref: m.pref, gone: !!m.gone_at, stores: storesOf.get(m.customer_id) ?? [] })
  }
  return { orgs: [...orgs.values()] }
}
