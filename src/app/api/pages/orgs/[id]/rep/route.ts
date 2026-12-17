import { z } from 'zod'
import { body, idOf, withDp } from '@/lib/dp/api'
import { setSalesRep } from '@/lib/org/reps'
import { orgDetail } from '@/lib/org/service'

export const maxDuration = 300

/** 営業担当を決める（'' = 該当なし）。容器ナビの会員にも入れる。同じ名前でもう一度呼ぶと、入っていない会員だけ入れ直す */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withDp(async (ctx) => {
    const { rep } = await body(request, z.object({ rep: z.string().max(100) }))
    const r = await setSalesRep(ctx, idOf(id), rep)
    return { message: r.message, detail: await orgDetail(idOf(id)) }
  })
}
