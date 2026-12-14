import { z } from 'zod'
import { body, idOf, withDp } from '@/lib/dp/api'
import { orgDetail, renameStore, setParent, updateOrg } from '@/lib/org/service'

type P = { params: Promise<{ id: string }> }

export async function GET(_: Request, { params }: P) {
  const { id } = await params
  return withDp(() => orgDetail(idOf(id)))
}

const patch = z.object({
  name: z.string().optional(), kind: z.enum(['normal', 'agent']).optional(), note: z.string().nullable().optional(),
  store: z.object({ id: z.number().int().positive(), name: z.string() }).optional(),
  // 本部：id か name で本部の下に入れる。null で本部から外す
  parent: z.object({ id: z.number().int().positive().nullable().optional(), name: z.string().nullable().optional() }).nullable().optional(),
})

/** 企業名・代行かどうか・メモ、店舗名の修正、本部の付け外し */
export async function PATCH(request: Request, { params }: P) {
  const { id } = await params
  return withDp(async (ctx) => {
    const { store, parent, ...rest } = await body(request, patch)
    if (store) await renameStore(ctx, store.id, store.name)
    if (parent !== undefined) await setParent(ctx, idOf(id), parent)
    await updateOrg(ctx, idOf(id), rest)
    return orgDetail(idOf(id))
  })
}
