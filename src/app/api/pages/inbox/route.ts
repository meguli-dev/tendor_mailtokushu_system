import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { counts, decideHint, decideLogin, decideStore, inbox } from '@/lib/org/service'

export async function GET() {
  return withDp(async () => ({ ...(await inbox()), counts: await counts() }))
}

const store = z.object({ destination_id: z.number().int().nullable(), name: z.string(), pref: z.string().nullable() })
const input = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('login'), customer_id: z.number().int().positive(), action: z.enum(['ok', 'test', 'hold']),
    org_id: z.number().int().positive().nullable().optional(), org_name: z.string().nullable().optional(), hq_name: z.string().nullable().optional(),
    stores: z.array(store).optional(),
    sales_rep: z.string().max(100).nullable().optional(),   // '' = 該当なし
  }),
  z.object({ type: z.literal('store'), store_id: z.number().int().positive(), name: z.string().nullable().optional() }),
  z.object({ type: z.literal('hint'), hint_id: z.number().int().positive(), answer: z.enum(['different', 'escalate', 'agent', 'not_agent']), note: z.string().nullable().optional() }),
])

/** 確認待ちに答えを出す（人がOKを出したら登録） */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const v = await body(request, input)
    if (v.type === 'login') return decideLogin(ctx, v)
    if (v.type === 'store') return decideStore(ctx, v)
    return decideHint(ctx, v)
  })
}
