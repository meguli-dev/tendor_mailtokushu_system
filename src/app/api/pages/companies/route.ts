import { body, withDp } from '@/lib/dp/api'
import { createCompanySchema } from '@/lib/dp/schemas'
import { createCompany, listCompanies } from '@/lib/dp/service'

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? undefined
  return withDp(() => listCompanies(q))
}

export async function POST(request: Request) {
  return withDp(async (ctx) => createCompany(await body(request, createCompanySchema), ctx))
}
