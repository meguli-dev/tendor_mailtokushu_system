import { body, idOf, withDp } from '@/lib/dp/api'
import { categoryUpdateSchema, updateCategory } from '@/lib/dp/categories'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDp(async (ctx) => updateCategory(idOf((await params).id), await body(request, categoryUpdateSchema), ctx), { admin: true })
}
