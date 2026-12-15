import { body, withDp } from '@/lib/dp/api'
import { createMaker, listMakers, makerSchema } from '@/lib/dp/makers'

/** メーカーの一覧 */
export async function GET() {
  return withDp(() => listMakers())
}

export async function POST(request: Request) {
  return withDp(async (ctx) => createMaker(await body(request, makerSchema), ctx))
}
