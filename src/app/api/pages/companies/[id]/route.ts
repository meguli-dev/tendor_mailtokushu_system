import { body, idOf, withDp } from '@/lib/dp/api'
import { runCompanyAction } from '@/lib/dp/actions'
import { companyActionSchema, updateCompanySchema } from '@/lib/dp/schemas'
import { getCompany, updateCompany } from '@/lib/dp/service'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => getCompany(idOf((await params).id)))
}

export async function PATCH(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => updateCompany(idOf((await params).id), await body(request, updateCompanySchema), ctx))
}

/** 店舗・価格グループ・専用ページの操作（body.action で振り分け） */
export async function POST(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => runCompanyAction(idOf((await params).id), await body(request, companyActionSchema), ctx))
}
