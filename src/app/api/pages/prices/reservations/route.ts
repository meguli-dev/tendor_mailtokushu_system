import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { cancelReservations, changePricesNow, checkReservations, createReservations, listReservations } from '@/lib/dp/reserve'

export const maxDuration = 300

/** 価格の予約の一覧。state = waiting これから / past 済んだもの */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const nums = (s: string | null) => (s ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0)
  return withDp(() => listReservations({
    state: sp.get('state') === 'past' ? 'past' : 'waiting', q: sp.get('q') ?? '', page: Math.max(0, Number(sp.get('page')) || 0),
    company_id: nums(sp.get('company_id'))[0], set_ids: sp.get('set_ids') ? nums(sp.get('set_ids')) : undefined,
  }))
}

const id = z.number().int().positive()
const target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('set'), set_id: id }),
  z.object({ kind: z.literal('page'), company_id: id, key: z.string().min(1).max(500), price_list_id: id }),
  z.object({ kind: z.literal('line'), line_id: id, price_list_id: id }),
  z.object({ kind: z.literal('cost'), cost_id: id }),
])
const when = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日付を選んでください'), hour: z.number().int().min(0).max(23) })
const item = z.object({ target, unit_price: z.number(), when })
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('check'), items: z.array(item).min(1).max(5000) }),
  z.object({ action: z.literal('create'), items: z.array(item).min(1).max(5000) }),
  z.object({ action: z.literal('now'), items: z.array(item.omit({ when: true })).min(1).max(50) }),
  z.object({ action: z.literal('cancel'), ids: z.array(id).min(1).max(5000) }),
])

/** 確かめる・予約する・今すぐ変える・取り消す */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const v = await body(request, input)
    if (v.action === 'cancel') return cancelReservations(v.ids, ctx)
    if (v.action === 'now') return changePricesNow(v.items.map((i) => ({ ...i, when: 'now' as const })), ctx)
    if (v.action === 'create') return createReservations(v.items, ctx)
    return { checks: (await checkReservations(v.items)).checks }
  }, { admin: true })
}
