// カテゴリの管理。正はBカート。業務ポータルは写しを持ち、追加・変更はBカートに書いてから写しを直す
import { z } from 'zod'
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { bcart, createdId } from './bcart'
import { DEDICATED_CATEGORY_IDS } from './constants'
import { DpError, type DpCtx } from './errors'
import { productTestMode, syncCategories } from './products'
import { logEvent } from './service'

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1, 'カテゴリ名を入れてください').max(100),
  parent_id: z.number().int().positive().nullable(),
  visible: z.boolean().default(false),
})
export const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1, 'カテゴリ名を入れてください').max(100),
  visible: z.boolean(),
})

interface Row { id: number; name: string; parent_id: number | null; flag: number | null; path: string; created_here: number; synced_at: string }
const key = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
const nowIso = () => new Date().toISOString()
const rows = () => d1All<Row>('SELECT id, name, parent_id, flag, path, created_here, synced_at FROM dp_bcart_categories')

/** カテゴリの一覧（木に組むのは画面側）。products はそのカテゴリに直接入っている通常商品の数 */
export async function listCategories() {
  let cats = await rows()
  if (!cats.length) { await syncCategories(); cats = await rows() }
  const counts = await d1All<{ category_id: number; n: number }>(
    'SELECT category_id, COUNT(DISTINCT product_id) AS n FROM dp_bcart_sets WHERE is_dedicated = 0 AND category_id IS NOT NULL GROUP BY category_id')
  const countOf = new Map(counts.map((c) => [c.category_id, c.n]))
  return {
    categories: cats.map((c) => ({
      id: c.id, name: c.name, parent_id: c.parent_id || null, visible: c.flag !== 0, path: c.path,
      products: countOf.get(c.id) ?? 0, created_here: !!c.created_here, dedicated: DEDICATED_CATEGORY_IDS.includes(c.id),
    })),
    synced_at: cats.reduce((m, c) => (c.synced_at > m ? c.synced_at : m), ''),
    test_mode: productTestMode(),
  }
}

function assertSiblingName(cats: Row[], name: string, parentId: number | null, exceptId?: number) {
  const hit = cats.find((c) => c.id !== exceptId && (c.parent_id || null) === parentId && key(c.name) === key(name))
  if (hit) throw new DpError(`同じ場所に同じ名前のカテゴリがすでにあります（${hit.path}）`)
}

/** カテゴリを追加する（Bカートに作る）。テスト中は必ず非表示で作る */
export async function createCategory(input: z.infer<typeof categoryCreateSchema>, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('カテゴリを追加できるのは管理者だけです', 403)
  const cats = await rows()
  const parent = input.parent_id ? cats.find((c) => c.id === input.parent_id) : null
  if (input.parent_id && !parent) throw new DpError('上のカテゴリが見つかりません。取り込み直してからやり直してください')
  if (parent && DEDICATED_CATEGORY_IDS.includes(parent.id)) throw new DpError('専用ページ用のカテゴリの下には追加できません')
  assertSiblingName(cats, input.name, input.parent_id)
  const visible = productTestMode() ? false : input.visible
  const res = await bcart('POST', '/categories', { categories: [{ name: input.name, parent_category_id: input.parent_id, flag: visible ? 1 : 0 }] })
  const id = createdId(res, 'categories', 'category')
  if (!id) throw new DpError('Bカートにカテゴリを作れませんでした（作られたカテゴリの番号が返ってきませんでした）', 502)
  const path = parent ? `${parent.path} > ${input.name}` : input.name
  await d1All(
    `INSERT INTO dp_bcart_categories (id, name, parent_id, flag, path, synced_at, created_here) VALUES (?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, flag = excluded.flag, path = excluded.path, synced_at = excluded.synced_at, created_here = 1`,
    [id, input.name, input.parent_id, visible ? 1 : 0, path, nowIso()])
  await logEvent(ctx, 'category_create', {}, { id, path, visible })
  return { id, path, visible }
}

/** 名前と表示・非表示を変える（Bカートに書く）。テスト中は、業務ポータルから作ったカテゴリだけ */
export async function updateCategory(id: number, input: z.infer<typeof categoryUpdateSchema>, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('カテゴリを変更できるのは管理者だけです', 403)
  const cats = await rows()
  const cur = cats.find((c) => c.id === id)
  if (!cur) throw new DpError('カテゴリが見つかりません', 404)
  if (DEDICATED_CATEGORY_IDS.includes(id)) throw new DpError('専用ページ用のカテゴリは変更できません')
  if (productTestMode() && !cur.created_here) throw new DpError('テスト中は、業務ポータルから追加したカテゴリだけ変更できます')
  assertSiblingName(cats, input.name, cur.parent_id || null, id)
  const visible = productTestMode() ? false : input.visible
  await bcart('PATCH', `/categories/${id}`, { name: input.name, flag: visible ? 1 : 0 })
  // 名前が変わると、下のカテゴリの道筋（「A > B > C」）も変わるので、まとめて直す
  cur.name = input.name; cur.flag = visible ? 1 : 0
  const byId = new Map(cats.map((c) => [c.id, c]))
  const pathOf = (cid: number) => { const out: string[] = []; for (let c = byId.get(cid), i = 0; c && i < 8; c = c.parent_id ? byId.get(c.parent_id) : undefined, i++) out.unshift(c.name); return out.join(' > ') }
  const changed = cats.filter((c) => c.id === id || pathOf(c.id) !== c.path)
  await d1Batch(changed.map((c) => ({ sql: 'UPDATE dp_bcart_categories SET name = ?, flag = ?, path = ? WHERE id = ?', params: [c.name, c.flag, pathOf(c.id), c.id] })))
  await logEvent(ctx, 'category_update', {}, { id, name: input.name, visible })
  return { id }
}

/** Bカートのカテゴリを取り込み直す */
export async function refreshCategories(ctx: DpCtx) {
  const r = await syncCategories()
  await logEvent(ctx, 'category_sync', {}, r)
  return r
}
