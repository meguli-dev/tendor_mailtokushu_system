import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { logEvent } from '@/lib/dp/service'
import { counts, registerInitial, syncAndIntake } from '@/lib/org/service'

export const maxDuration = 800

/** Bカートの会員・配送先を取り込む（読むだけ）。initial: true で、今いる会員を最初に全部登録する */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const { initial } = await body(request, z.object({ initial: z.boolean().default(false) }))
    const result: Record<string, unknown> = await syncAndIntake()
    if (initial && result.initial_needed) Object.assign(result, await registerInitial(ctx), { initial_needed: false })
    await logEvent(ctx, 'sync', {}, { target: 'orgs', initial, ...result })
    return { ...result, counts: await counts() }
  }, { admin: true })
}
