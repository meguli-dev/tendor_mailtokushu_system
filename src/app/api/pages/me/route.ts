import { withDp } from '@/lib/dp/api'

export async function GET() {
  return withDp(async (ctx) => ({ id: ctx.memberId, name: ctx.memberName, role: ctx.role, can_apply: ctx.role === 'admin' }))
}
