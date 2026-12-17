/** 卸価格（youkinavi_cost_master）の一覧と、いつ・いくらだったか（サーバー専用） */
import { d1All } from '@/lib/d1/server-db'
import { searchWords } from './service'

const likeEsc = (w: string) => w.replace(/[\\%_]/g, (m) => '\\' + m)
const PAGE = 50

/** 卸価格の一覧。q はメーカー・コード・商品名 */
export async function listCosts(q = '', page = 0) {
  const ws = searchWords(q)
  const where = ['c.active = 1', ...ws.map(() => "lower(coalesce(c.maker_name, '') || ' ' || coalesce(c.code, '') || ' ' || c.name) LIKE ? ESCAPE '\\'")].join(' AND ')
  const args = ws.map((w) => `%${likeEsc(w)}%`)
  const [rows, [count]] = await Promise.all([
    d1All<{ id: number; maker_name: string | null; code: string | null; name: string; nyusu: number | null; price_new: number | null; changed_at: string | null; next_at: string | null; next_price: number | null }>(
      `SELECT c.id, c.maker_name, c.code, c.name, c.nyusu, c.price_new,
              (SELECT max(h.created_at) FROM youkinavi_price_history h WHERE h.cost_master_id = c.id AND h.action = 'update') changed_at,
              (SELECT r.run_at FROM dp_price_reservations r WHERE r.target_key = 'cost:' || c.id AND r.status = 'waiting' ORDER BY r.run_at LIMIT 1) next_at,
              (SELECT r.unit_price FROM dp_price_reservations r WHERE r.target_key = 'cost:' || c.id AND r.status = 'waiting' ORDER BY r.run_at LIMIT 1) next_price
         FROM youkinavi_cost_master c WHERE ${where} ORDER BY c.maker_id, c.code, c.id LIMIT ? OFFSET ?`, [...args, PAGE, Math.max(0, page) * PAGE]),
    d1All<{ n: number }>(`SELECT count(*) n FROM youkinavi_cost_master c WHERE ${where}`, args),
  ])
  return { rows, total: count?.n ?? 0, page, page_size: PAGE }
}

/** 1つの商品の卸価格が、いつ・いくらだったか（新しい順）。変更の記録から期間を組み立てる */
export async function costTimeline(id: number) {
  const [[c], hist] = await Promise.all([
    d1All<{ name: string; code: string | null; price_new: number | null; created_at: string }>('SELECT name, code, price_new, created_at FROM youkinavi_cost_master WHERE id = ?', [id]),
    d1All<{ id: number; old_price: number | null; new_price: number | null; action: string; operator: string; source: string | null; created_at: string }>(
      `SELECT id, old_price, new_price, action, operator, source, created_at FROM youkinavi_price_history WHERE cost_master_id = ? AND action IN ('create', 'update') ORDER BY created_at, id`, [id]),
  ])
  if (!c) return { name: '', periods: [] }
  const periods: Array<{ id: number; from: string | null; to: string | null; unit_price: number | null; by: string | null; source: string | null }> = []
  // 最初の変更より前の価格（いつからかは記録がない）
  if (!hist.length) periods.push({ id: 0, from: null, to: null, unit_price: c.price_new, by: null, source: null })
  else if (hist[0].action === 'update') periods.push({ id: 0, from: null, to: hist[0].created_at, unit_price: hist[0].old_price, by: null, source: null })
  hist.forEach((h, i) => periods.push({ id: h.id, from: h.created_at, to: hist[i + 1]?.created_at ?? null, unit_price: h.new_price, by: h.operator, source: h.source }))
  return { name: [c.code, c.name].filter(Boolean).join(' '), periods: periods.reverse() }
}

/** 卸価格の変更の一覧（新しい順） */
export async function listCostChanges(q = '', page = 0) {
  const ws = searchWords(q)
  const where = ["h.action = 'update'", ...ws.map(() => "lower(coalesce(c.maker_name, '') || ' ' || coalesce(h.code, '') || ' ' || coalesce(h.name, '')) LIKE ? ESCAPE '\\'")].join(' AND ')
  const args = ws.map((w) => `%${likeEsc(w)}%`)
  const from = 'youkinavi_price_history h LEFT JOIN youkinavi_cost_master c ON c.id = h.cost_master_id'
  const [rows, [count]] = await Promise.all([
    d1All<{ id: number; cost_id: number | null; maker_name: string | null; code: string | null; name: string | null; old_price: number | null; new_price: number | null; operator: string; source: string | null; created_at: string }>(
      `SELECT h.id, h.cost_master_id cost_id, c.maker_name, h.code, h.name, h.old_price, h.new_price, h.operator, h.source, h.created_at FROM ${from} WHERE ${where} ORDER BY h.created_at DESC, h.id DESC LIMIT ? OFFSET ?`, [...args, PAGE, Math.max(0, page) * PAGE]),
    d1All<{ n: number }>(`SELECT count(*) n FROM ${from} WHERE ${where}`, args),
  ])
  return { rows, total: count?.n ?? 0, page, page_size: PAGE }
}
