// メーカーの管理。原価マスタと同じメーカーの表（youkinavi_makers）を、通常商品の登録でも使う
import { z } from 'zod'
import { d1All } from '@/lib/d1/server-db'
import { DpError, type DpCtx } from './errors'
import { logEvent } from './service'

export const makerSchema = z.object({
  name: z.string().trim().min(1, 'メーカー名を入れてください').max(60),
  buy_route: z.string().trim().max(60).nullish(),
  unit: z.string().trim().max(10).nullish(),
  freight_fee: z.number().min(0).max(1000000).nullish(),
  motobarai: z.string().trim().max(120).nullish(),
  qty_rule: z.string().trim().max(300).nullish(),
  region_rule: z.string().trim().max(300).nullish(),
  note: z.string().trim().max(500).nullish(),
})
export type MakerInput = z.infer<typeof makerSchema>

export interface Maker {
  id: string; name: string; buy_route: string | null; unit: string | null; freight_fee: number | null
  motobarai: string | null; qty_rule: string | null; region_rule: string | null; note: string | null; products: number; costs: number
  /** 配達条件・商品ごと・サンプルなど、そのほかの運賃の決まり（いまは見るだけ） */
  rules: Array<{ type: string | null; condition: string | null; freight: string | null }>
}

const key = (s: string) => s.normalize('NFKC').replace(/[\s・]/g, '').toLowerCase()
/** 「中央化学（エル）」「福助工業（容器）」のような後ろのかっこ書きを外した名前。同じメーカーとして数えるために使う */
const baseKey = (s: string) => key(s.normalize('NFKC').replace(/\s*\(.*\)\s*$/, '').replace(/【.*】\s*$/, ''))
const nowIso = () => new Date().toISOString()
const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null)

/** Bカートの通常セットの仕入先コードの先頭にあるメーカー名と、その通常商品の数 */
async function bcartMakerNames() {
  const rows = await d1All<{ maker: string; products: number }>(
    `SELECT maker, COUNT(DISTINCT product_id) products FROM (
       SELECT product_id, trim(substr(maker_code, 1, instr(replace(maker_code, ' ', '　') || '　', '　') - 1)) maker
         FROM dp_bcart_sets WHERE is_dedicated = 0 AND maker_code IS NOT NULL AND maker_code <> '' AND instr(replace(maker_code, ' ', '　'), '　') > 0)
      WHERE maker <> '' GROUP BY maker ORDER BY products DESC`)
  return rows.filter((r) => !/^[\d\s-]+$/.test(r.maker) && !/^[A-Za-z0-9-]+$/.test(r.maker))
}

/** メーカーの一覧と、Bカートにはあるのに一覧にないメーカー名 */
export async function listMakers() {
  const [rows, names, extra] = await Promise.all([
    d1All<Omit<Maker, 'products' | 'rules'>>(
      `SELECT m.id, m.name, m.buy_route, m.unit, m.freight_fee, m.motobarai, m.qty_rule, m.region_rule, m.note,
              (SELECT COUNT(*) FROM youkinavi_cost_master c WHERE c.maker_id = m.id) AS costs
         FROM youkinavi_makers m ORDER BY m.id`),
    bcartMakerNames(),
    d1All<{ rule_type: string | null; maker_name: string | null; condition: string | null; freight: string | null }>(
      "SELECT rule_type, maker_name, condition, freight FROM youkinavi_maker_freight_rules WHERE rule_type <> '地域運賃' ORDER BY id").catch(() => []),
  ])
  const count = new Map<string, number>()
  for (const n of names) count.set(baseKey(n.maker), (count.get(baseKey(n.maker)) ?? 0) + n.products)
  const makers: Maker[] = rows.map((m) => ({
    ...m, products: count.get(baseKey(m.name)) ?? 0,
    rules: extra.filter((r) => r.maker_name && key(r.maker_name) === key(m.name)).map((r) => ({ type: r.rule_type, condition: r.condition, freight: r.freight })),
  }))
  const known = new Set(makers.map((m) => baseKey(m.name)))
  // かっこ書きの違いは同じメーカーとしてまとめ、名前は短いほう（かっこなし）を出す
  const miss = new Map<string, { name: string; products: number }>()
  for (const n of names) {
    const k = baseKey(n.maker)
    if (known.has(k)) continue
    const cur = miss.get(k)
    const name = n.maker.normalize('NFKC').replace(/\s*\(.*\)\s*$/, '').replace(/【.*】\s*$/, '').trim()
    miss.set(k, { name: cur && cur.name.length <= name.length ? cur.name : name, products: (cur?.products ?? 0) + n.products })
  }
  // 1商品だけの名前は打ち間違いが多いので出さない
  const missing = [...miss.values()].filter((m) => m.products >= 2).sort((a, b) => b.products - a.products)
  return { makers: makers.sort((a, b) => b.products - a.products || a.name.localeCompare(b.name, 'ja')), missing }
}

/** 登録画面で選ぶメーカー名 */
export async function makerNames(): Promise<string[]> {
  return (await listMakers()).makers.map((m) => m.name)
}

async function assertUniqueName(name: string, exceptId?: string) {
  const rows = await d1All<{ id: string; name: string }>('SELECT id, name FROM youkinavi_makers')
  const hit = rows.find((r) => r.id !== exceptId && key(r.name) === key(name))
  if (hit) throw new DpError(`同じ名前のメーカーがすでにあります（${hit.name}）`)
}

export async function createMaker(input: MakerInput, ctx: DpCtx) {
  await assertUniqueName(input.name)
  const [last] = await d1All<{ n: number | null }>("SELECT MAX(CAST(substr(id, 2) AS INTEGER)) AS n FROM youkinavi_makers WHERE id GLOB 'M[0-9]*'")
  const id = `M${String((last?.n ?? 0) + 1).padStart(3, '0')}`
  await d1All(
    'INSERT INTO youkinavi_makers (id, name, buy_route, unit, freight_fee, motobarai, qty_rule, region_rule, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, input.name, blank(input.buy_route), blank(input.unit) ?? 'ケース', input.freight_fee ?? null, blank(input.motobarai), blank(input.qty_rule), blank(input.region_rule), blank(input.note)])
  await logEvent(ctx, 'maker_create', {}, { id, name: input.name })
  return { id }
}

export async function updateMaker(id: string, input: MakerInput, ctx: DpCtx) {
  const [cur] = await d1All<{ id: string; name: string }>('SELECT id, name FROM youkinavi_makers WHERE id = ?', [id])
  if (!cur) throw new DpError('メーカーが見つかりません', 404)
  await assertUniqueName(input.name, id)
  await d1All(
    'UPDATE youkinavi_makers SET name = ?, buy_route = ?, unit = ?, freight_fee = ?, motobarai = ?, qty_rule = ?, region_rule = ?, note = ?, updated_at = ? WHERE id = ?',
    [input.name, blank(input.buy_route), blank(input.unit), input.freight_fee ?? null, blank(input.motobarai), blank(input.qty_rule), blank(input.region_rule), blank(input.note), nowIso(), id])
  // 原価マスタに写してあるメーカー名もそろえる
  if (cur.name !== input.name) await d1All('UPDATE youkinavi_cost_master SET maker_name = ? WHERE maker_id = ?', [input.name, id])
  await logEvent(ctx, 'maker_update', {}, { id, name: input.name, before: cur.name })
  return { id }
}

/** 削除できるのは、原価マスタでも通常商品でも使っていないメーカーだけ */
export async function deleteMaker(id: string, ctx: DpCtx) {
  const m = (await listMakers()).makers.find((x) => x.id === id)
  if (!m) throw new DpError('メーカーが見つかりません', 404)
  if (m.costs > 0) throw new DpError(`原価マスタに${m.costs.toLocaleString('ja-JP')}件あるので削除できません`)
  if (m.products > 0) throw new DpError(`通常商品が${m.products.toLocaleString('ja-JP')}件あるので削除できません`)
  await d1All('DELETE FROM youkinavi_makers WHERE id = ?', [id])
  await logEvent(ctx, 'maker_delete', {}, { id, name: m.name })
  return { ok: true }
}
