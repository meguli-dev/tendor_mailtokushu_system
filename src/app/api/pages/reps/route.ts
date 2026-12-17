import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { addRep, listReps, removeRep } from '@/lib/org/reps'

/** 営業担当の一覧（名前は容器ナビの代理店） */
export async function GET() {
  return withDp(() => listReps())
}
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const v = await body(request, z.object({ action: z.enum(['add', 'remove']), name: z.string().trim().min(1).max(100) }))
    return v.action === 'add' ? addRep(ctx, v.name) : removeRep(ctx, v.name)
  }, { admin: true })
}
