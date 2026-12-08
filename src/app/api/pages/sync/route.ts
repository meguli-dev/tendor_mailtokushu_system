import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { logEvent, syncStatus } from '@/lib/dp/service'
import { syncCatalog, syncCustomers } from '@/lib/dp/sync'

export const maxDuration = 800

export async function GET() {
  return withDp(() => syncStatus())
}

/** Bカートの会員・商品セットを取り込み直す（検索用の写し） */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const { target } = await body(request, z.object({ target: z.enum(['customers', 'catalog', 'all']).default('all') }))
    const result: Record<string, unknown> = {}
    if (target !== 'catalog') Object.assign(result, await syncCustomers())
    if (target !== 'customers') Object.assign(result, await syncCatalog())
    await logEvent(ctx, 'sync', {}, result)
    return { ...result, status: await syncStatus() }
  }, { admin: true })
}
