// 通常商品の一覧と中身（Bカートから取り込んだ写しを読む）。書き込みはしない
import { d1All } from '@/lib/d1/server-db'
import { DpError } from './errors'
import { searchWords } from './service'

const likeEsc = (w: string) => w.replace(/[\\%_]/g, (m) => '\\' + m)
const firstImage = (json: string | null): string => {
  try { const a = JSON.parse(json ?? '[]') as unknown; return Array.isArray(a) && typeof a[0] === 'string' ? a[0] : '' } catch { return '' }
}
const PAGE = 50

export interface RegularProductRow {
  product_id: number; name: string; flag: string | null; sets: number
  min_price: number | null; max_price: number | null; image: string; draft_id: number | null
}

/** 通常商品の一覧。q は商品名・セット名・型番・仕入先コードのどれでも引ける */
export async function listRegularProducts(q = '', page = 0) {
  const words = searchWords(q)
  const where = ['is_dedicated = 0', ...words.map(() => "search_key LIKE ? ESCAPE '\\'")].join(' AND ')
  const args = words.map((w) => `%${likeEsc(w)}%`)
  const [rows, [count], drafts] = await Promise.all([
    d1All<{ product_id: number; name: string; flag: string | null; sets: number; min_price: number | null; max_price: number | null; images: string | null }>(
      `SELECT product_id, MAX(product_name) AS name, MAX(product_flag) AS flag, COUNT(*) AS sets,
              MIN(unit_price) AS min_price, MAX(unit_price) AS max_price, MAX(product_images) AS images
         FROM dp_bcart_sets WHERE ${where} GROUP BY product_id ORDER BY product_id DESC LIMIT ? OFFSET ?`, [...args, PAGE, Math.max(0, page) * PAGE]),
    d1All<{ n: number }>(`SELECT COUNT(DISTINCT product_id) AS n FROM dp_bcart_sets WHERE ${where}`, args),
    d1All<{ id: number; bcart_product_id: number }>('SELECT id, bcart_product_id FROM dp_product_drafts WHERE bcart_product_id IS NOT NULL').catch(() => []),
  ])
  const draftOf = new Map(drafts.map((d) => [d.bcart_product_id, d.id]))
  const products: RegularProductRow[] = rows.map((r) => ({
    product_id: r.product_id, name: r.name, flag: r.flag, sets: r.sets, min_price: r.min_price, max_price: r.max_price,
    image: firstImage(r.images), draft_id: draftOf.get(r.product_id) ?? null,
  }))
  return { products, total: count?.n ?? 0, page, page_size: PAGE }
}

/** 通常商品1つの中身（通常セットと、載っている専用ページの数） */
export async function getRegularProduct(productId: number) {
  const sets = await d1All<{
    id: number; product_name: string; product_flag: string | null; category_id: number | null; name: string; product_no: string | null
    unit_price: number | null; quantity: number | null; unit: string | null; set_flag: string | null; maker_code: string | null
    tax_type_id: number | null; product_images: string | null; synced_at: string
  }>(`SELECT id, product_name, product_flag, category_id, name, product_no, unit_price, quantity, unit, set_flag, maker_code, tax_type_id, product_images, synced_at
        FROM dp_bcart_sets WHERE product_id = ? AND is_dedicated = 0 ORDER BY id`, [productId])
  if (!sets.length) throw new DpError('通常商品が見つかりません', 404)
  const head = sets[0]
  const [[cat], [draft], used] = await Promise.all([
    head.category_id ? d1All<{ path: string }>('SELECT path FROM dp_bcart_categories WHERE id = ?', [head.category_id]).catch(() => []) : Promise.resolve([]),
    d1All<{ id: number }>('SELECT id FROM dp_product_drafts WHERE bcart_product_id = ?', [productId]).catch(() => []),
    d1All<{ source_set_id: number; n: number }>(
      `SELECT source_set_id, COUNT(DISTINCT sheet_id) AS n FROM dp_sheet_lines
        WHERE source_set_id IN (${sets.map(() => '?').join(',')}) GROUP BY source_set_id`, sets.map((s) => s.id)).catch(() => []),
  ])
  const usedOf = new Map(used.map((u) => [u.source_set_id, u.n]))
  return {
    product_id: productId, name: head.product_name, flag: head.product_flag, category: cat?.path ?? null,
    image: firstImage(head.product_images), draft_id: draft?.id ?? null, synced_at: head.synced_at,
    sets: sets.map((s) => ({
      id: s.id, name: s.name, product_no: s.product_no, unit_price: s.unit_price, quantity: s.quantity, unit: s.unit,
      flag: s.set_flag, maker_code: s.maker_code, tax_type_id: s.tax_type_id, pages: usedOf.get(s.id) ?? 0,
    })),
  }
}
