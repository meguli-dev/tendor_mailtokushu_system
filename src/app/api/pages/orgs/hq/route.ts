import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { decideHq, hqOverview } from '@/lib/org/service'

/** 本部の一覧と、本部の候補 */
export async function GET() {
  return withDp(() => hqOverview())
}

const schema = z.object({
  group_id: z.number().int().positive(), action: z.enum(['apply', 'dismiss']),
  name: z.string().nullable().optional(), parent_id: z.number().int().positive().nullable().optional(),
})

/** 本部の候補への答え（まとめる／フランチャイズではない） */
export async function POST(request: Request) {
  return withDp(async (ctx) => decideHq(ctx, await body(request, schema)))
}
