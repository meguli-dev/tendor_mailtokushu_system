/**
 * 販売価格が変わったことを、事務にメールで知らせる。
 *   初回登録は入れない。業務ポータル・予約・Bカートの管理画面のどこで変えても1通にまとめる。
 *   1時間ごとに見に行き、変わったものがあるときだけ送る。通知先がいないあいだは送らない（2日より前の分はさかのぼらない）
 */
import { d1All } from '@/lib/d1/server-db'
import { esc, portalLink, recipientsOf, send, subjectPrefix } from '@/lib/org/notify'
import { CHANGE_WHERE, customerNames, memberChanges, specialPrices, type PriceVersion, type PriceVia } from './price-history'

const VIA: Record<PriceVia, string> = { start: '', new: '', bcart: '容器ナビの管理画面', screen: '業務ポータル', mcp: '業務ポータル（Claude）', gpt: '業務ポータル（GPT）', system: '業務ポータル', reserve: '業務ポータルの予約' }
const yen = (n: number | null) => (n == null ? '—' : `${Number(n).toLocaleString('ja-JP', { maximumFractionDigits: 2 })}円`)
const jst = (iso: string) => { const d = new Date(Date.parse(iso) + 9 * 3600_000).toISOString(); return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} ${d.slice(11, 16)}` }
const idList = (s: string | null) => [...new Set((s || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0))]
/** 社内の確認用の会員は、お客様の一覧に出さない */
const internal = () => new Set(idList(`${process.env.DP_INTERNAL_CUSTOMER_IDS ?? '10000,10001'},${process.env.DP_STAFF_CUSTOMER_IDS ?? '10020,10269'}`))
const MAX = 200

/** 1件分の文面。販売価格（単価 × 入数）を主に、単価も添える */
function change(before: number | null, after: number | null, qBefore: number | null, qAfter: number | null) {
  const sell = (u: number | null, q: number | null) => (u == null ? null : Math.round(u * (q ?? 1) * 100) / 100)
  const a = `${yen(sell(before, qBefore))} → <b>${yen(sell(after, qAfter))}</b>`
  const b = before === after ? '' : `（単価 ${yen(before)} → ${yen(after)}）`
  const q = qBefore !== qAfter ? `（入数 ${qBefore ?? '—'} → ${qAfter ?? '—'}）` : ''
  return a + b + q
}

export function priceMailHtml(rows: PriceVersion[], names: Map<number, string>): string {
  const skip = internal()
  const who = (ids: number[]) => {
    const list = ids.filter((i) => !skip.has(i))
    const head = list.slice(0, 5).map((i) => `${esc(names.get(i) ?? '')}（会員 ${i}）`).join('、')
    return list.length > 5 ? `${head} ほか ${list.length - 5}会員` : head
  }
  const blocks = new Map<string, { title: string; items: string[] }>()
  for (const v of rows.slice(0, MAX)) {
    const key = `${v.is_dedicated}:${v.product_id}`
    const b = blocks.get(key) ?? blocks.set(key, { title: `${v.is_dedicated ? '専用ページ' : '通常商品'}：${esc(v.product_name)}`, items: [] }).get(key)!
    const c = memberChanges(v)
    const lines: string[] = []
    if (c.base || v.prev_quantity !== v.quantity) {
      const special = specialPrices(v.special_price)
      const ids = v.is_dedicated ? who(idList(v.visible_customer_id).filter((i) => !special.has(i))) : 'すべての会員'
      lines.push(`${change(v.prev_unit_price, v.unit_price, v.prev_quantity, v.quantity)}${ids ? `<br>会員：${ids}` : ''}`)
    }
    for (const m of c.members) lines.push(`${change(m.before, m.after, v.prev_quantity, v.quantity)}<br>会員：${who(m.customer_ids)}`)
    b.items.push(`<li style="margin-bottom:8px">${esc(v.set_name)}（入数 ${v.quantity ?? 1}）<br>${lines.join('<br>')}<br><span style="color:#666;font-size:12px">${jst(v.valid_from)}・${VIA[v.via]}${v.member ? `・${esc(v.member)}` : ''}${v.via === 'bcart' ? '（朝の読み込みで気づいた時刻）' : ''}</span></li>`)
  }
  return [...blocks.values()].map((b) => `<p style="margin:16px 0 4px"><b>${b.title}</b></p><ul style="margin:0;padding-left:20px">${b.items.join('')}</ul>`).join('')
}

export async function notifyPriceChanges() {
  const to = await recipientsOf('price_change')
  if (!to.length || !process.env.RESEND_API_KEY) return { notified: 0, skipped: '通知先か送信の設定が未設定' }
  const t = new Date().toISOString()
  const since = new Date(Date.now() - 48 * 3600_000).toISOString()
  // 先に「お知らせした」の印を付けてから送る（同時に動いても二重に送らない）。送れなかったら印を戻す
  const taken = await d1All<{ id: number }>(`UPDATE dp_price_versions AS v SET notified_at = ? WHERE ${CHANGE_WHERE} AND v.notified_at IS NULL AND v.valid_from >= ? RETURNING id`, [t, since])
  const failedRes = await d1All<{ id: number; name: string; place: string; group_name: string; unit_price: number; run_at: string; error: string | null }>(
    `UPDATE dp_price_reservations SET notified_at = ? WHERE status = 'failed' AND notified_at IS NULL AND done_at >= ? RETURNING id, name, place, group_name, unit_price, run_at, error`, [t, since])
  if (!taken.length && !failedRes.length) return { notified: 0 }
  const ids = JSON.stringify(taken.map((r) => r.id))
  try {
    const rows = taken.length ? await d1All<PriceVersion>(
      `SELECT v.*, m.name member FROM dp_price_versions v LEFT JOIN sfa_members m ON m.id = v.member_id WHERE v.id IN (SELECT value FROM json_each(?)) ORDER BY v.is_dedicated DESC, v.product_name, v.set_id, v.id`, [ids]) : []
    const names = await customerNames(rows.slice(0, MAX).flatMap((r) => [...idList(r.visible_customer_id), ...specialPrices(r.special_price).keys(), ...specialPrices(r.prev_special_price).keys()]))
    const bad = failedRes.length ? `<p><b>予約した切り替えができなかったもの（${failedRes.length}件）</b></p><ul>${failedRes.slice(0, 50).map((r) => `<li>${esc([r.place, r.name, r.group_name].filter(Boolean).join('・'))} → ${yen(r.unit_price)}（${jst(r.run_at)} の予約）<br><span style="color:#b00">${esc((r.error ?? '').slice(0, 200))}</span></li>`).join('')}</ul>` : ''
    const title = rows.length ? `販売価格が${rows.length}件変わりました` : `価格の予約が${failedRes.length}件できませんでした`
    await send(to, `${subjectPrefix()}${title}`,
      `${bad}${rows.length ? `<p>販売価格（税抜・単価 × 入数）が変わりました。はじめて登録した価格は入っていません。</p>${priceMailHtml(rows, names)}` : ''}${rows.length > MAX ? `<p>ほか ${rows.length - MAX}件は、業務ポータルで見られます。</p>` : ''}${portalLink('/prices/history', '価格の履歴を開く')}`)
    return { notified: rows.length, failed_reservations: failedRes.length }
  } catch (e) {
    await d1All('UPDATE dp_price_versions SET notified_at = NULL WHERE id IN (SELECT value FROM json_each(?))', [ids])
    await d1All('UPDATE dp_price_reservations SET notified_at = NULL WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(failedRes.map((r) => r.id))])
    throw e
  }
}
