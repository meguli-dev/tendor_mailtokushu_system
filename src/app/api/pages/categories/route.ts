import { z } from 'zod'
import { body, withDp } from '@/lib/dp/api'
import { categoryCreateSchema, createCategory, listCategories, refreshCategories } from '@/lib/dp/categories'

/** カテゴリの一覧 */
export async function GET() {
  return withDp(() => listCategories())
}

const postSchema = z.union([z.object({ action: z.literal('refresh') }), categoryCreateSchema.extend({ action: z.literal('create').optional() })])

/** 追加（Bカートに作る）か、取り込み直し */
export async function POST(request: Request) {
  return withDp(async (ctx) => {
    const b = await body(request, postSchema)
    if (b.action === 'refresh') return refreshCategories(ctx)
    return createCategory({ name: b.name, parent_id: b.parent_id, visible: b.visible }, ctx)
  })
}
