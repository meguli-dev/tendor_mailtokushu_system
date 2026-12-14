import { body, idOf, withDp } from '@/lib/dp/api'
import { deleteDraft, getDraft, planDraft, publishDraft, registerDraft, updateDraft } from '@/lib/dp/products'
import { productDraftActionSchema, productDraftSchema } from '@/lib/dp/schemas'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => getDraft(idOf((await params).id)))
}

export async function PATCH(request: Request, { params }: Ctx) {
  return withDp(async () => updateDraft(idOf((await params).id), await body(request, productDraftSchema)))
}

export async function DELETE(_req: Request, { params }: Ctx) {
  return withDp(async (ctx) => deleteDraft(idOf((await params).id), ctx))
}

/** 確認（preview）・Bカートに登録（register）・公開／非表示（publish） */
export async function POST(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => {
    const id = idOf((await params).id)
    const a = await body(request, productDraftActionSchema)
    if (a.action === 'preview') return planDraft(id)
    if (a.action === 'register') return registerDraft(id, a.token, ctx)
    return publishDraft(id, a.visible, ctx)
  })
}
