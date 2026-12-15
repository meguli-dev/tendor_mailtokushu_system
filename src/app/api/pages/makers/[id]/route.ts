import { body, withDp } from '@/lib/dp/api'
import { deleteMaker, makerSchema, updateMaker } from '@/lib/dp/makers'

type P = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: P) {
  return withDp(async (ctx) => updateMaker((await params).id, await body(request, makerSchema), ctx))
}

export async function DELETE(_: Request, { params }: P) {
  return withDp(async (ctx) => deleteMaker((await params).id, ctx), { admin: true })
}
