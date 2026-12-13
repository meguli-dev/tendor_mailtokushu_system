import { z } from 'zod'
import { body, idOf, withDp } from '@/lib/dp/api'
import { relatedOfGroup, setGroupOrg } from '@/lib/org/service'

/** ?group=専用ページのグループID → その会社と、会社の会員・店舗 */
export async function GET(request: Request) {
  const group = new URL(request.url).searchParams.get('group') ?? ''
  return withDp(() => relatedOfGroup(idOf(group)))
}

/** 専用ページのグループの会社を決める・変える */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const v = await body(request, z.object({ group: z.number().int().positive(), org_id: z.number().int().positive() }))
    return setGroupOrg(ctx, v.group, v.org_id)
  })
}
