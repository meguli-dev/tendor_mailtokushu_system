import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { addScopeCustomer, checkScopeCustomer, listScope, removeScopeCustomer } from '@/lib/dp/scope'
import { logEvent } from '@/lib/dp/service'
import { counts, syncAndIntake } from '@/lib/org/service'

export const maxDuration = 800

/** ステージングで取り込んでいるテスト用の会員 */
export async function GET() {
  return withDp(() => listScope())
}

const schema = z.object({ action: z.enum(['check', 'add', 'remove']), customer_id: z.number().int().positive() })

/** check: 容器ナビの会員を確かめる（読むだけ）／ add: 追加して読み込む ／ remove: 外す */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const { action, customer_id } = await body(request, schema)
    if (action === 'check') return checkScopeCustomer(customer_id)
    if (action === 'remove') { await removeScopeCustomer(customer_id, ctx); await logEvent(ctx, 'scope_remove', {}, { customer_id }); return { scope: await listScope() } }
    const added = await addScopeCustomer(customer_id, ctx)
    const synced = await syncAndIntake()
    await logEvent(ctx, 'scope_add', {}, { customer_id, name: added.comp_name, ...synced })
    return { added, synced, scope: await listScope(), counts: await counts() }
  }, { admin: true })
}
