import { body, idOf, withDp } from '@/lib/dp/api'
import { runSheetAction } from '@/lib/dp/actions'
import { sheetActionSchema, updateSheetSchema } from '@/lib/dp/schemas'
import { deleteSheet, getSheet, updateSheet } from '@/lib/dp/service'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  return withDp(async () => getSheet(idOf((await params).id)))
}

export async function PATCH(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => updateSheet(idOf((await params).id), await body(request, updateSheetSchema), ctx))
}

/** 下書きの専用ページを消す（反映済みは消せない） */
export async function DELETE(_req: Request, { params }: Ctx) {
  return withDp(async (ctx) => deleteSheet(idOf((await params).id), ctx))
}

/** 行・価格・非表示・取り込み直し・ページグループの移動（body.action で振り分け） */
export async function POST(request: Request, { params }: Ctx) {
  return withDp(async (ctx) => runSheetAction(idOf((await params).id), await body(request, sheetActionSchema), ctx))
}
