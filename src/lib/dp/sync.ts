/**
 * Bカート → 中間DBの写し（検索用）
 *   会員: dp_bcart_customers / 商品セット: dp_bcart_sets
 *   正はBカート。反映前の差分はこの写しではなくBカートを直接読む（apply.ts）
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { bcartAll, makerCodeOf, productImagesOf, type BcartCustomer, type BcartProduct, type BcartSet } from './bcart'
import { DEDICATED_CATEGORY_IDS } from './constants'
import { loadScope, productInScope } from './scope'

async function upsertChunks(table: string, rows: Record<string, unknown>[]) {
  const db = createAdminClient()
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + 500))
    if (error) throw new Error(`${table}: ${error.message}`)
  }
}

export async function syncCustomers(given?: BcartCustomer[]) {
  const scope = await loadScope()
  const all = given ?? await bcartAll<BcartCustomer>('customers', 'customers')
  const list = scope ? all.filter((c) => scope.has(c.id)) : all
  const now = new Date().toISOString()
  await upsertChunks('dp_bcart_customers', list.map((c) => ({
    id: c.id,
    comp_name: c.comp_name ?? '',
    comp_name_kana: c.comp_name_kana,
    department: c.department,
    parent_name: c.parent_id,
    pref: c.pref,
    address: [c.address1, c.address2].filter(Boolean).join(''),
    tel: c.tel,
    price_group_id: c.price_group_id,
    synced_at: now,
  })))
  return { customers: list.length }
}

export function setRow(s: BcartSet, p: Pick<BcartProduct, 'name' | 'flag' | 'category_id' | 'visible_customer_id' | 'image' | 'sub_images'> | undefined, now: string) {
  return {
    id: s.id,
    product_id: s.product_id,
    product_name: p?.name ?? '',
    product_flag: p?.flag ?? null,
    category_id: p?.category_id ?? null,
    is_dedicated: p?.category_id != null && DEDICATED_CATEGORY_IDS.includes(p.category_id),
    product_visible_customer_id: p?.visible_customer_id ?? null,
    name: s.name ?? '',
    product_no: s.product_no,
    unit_price: s.unit_price,
    quantity: s.quantity,
    unit: s.unit,
    set_flag: s.set_flag,
    maker_code: makerCodeOf(s.customs),
    shipping_group_id: s.shipping_group_id,
    shipping_size: s.shipping_size,
    tax_type_id: s.tax_type_id,
    stock_flag: s.stock_flag,
    special_price: s.special_price && Object.keys(s.special_price).length ? s.special_price : null,
    description: s.description ?? null,
    product_images: productImagesOf(p),
    synced_at: now,
  }
}

export async function syncCatalog() {
  const products = await bcartAll<BcartProduct>('products', 'products', { fields: 'id,name,category_id,flag,visible_customer_id,image,sub_images' })
  const byId = new Map(products.map((p) => [p.id, p]))
  const scope = await loadScope()
  const sets = (await bcartAll<BcartSet>('product_sets', 'product_sets')).filter((x) => productInScope(byId.get(x.product_id)?.visible_customer_id, scope))
  const now = new Date().toISOString()
  await upsertChunks('dp_bcart_sets', sets.map((s) => setRow(s, byId.get(s.product_id), now)))
  return { products: products.length, sets: sets.length }
}
