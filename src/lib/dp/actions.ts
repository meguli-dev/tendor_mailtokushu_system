/** 画面API・MCP 共通の操作の振り分け */
import type { z } from 'zod'
import type { DpCtx } from './errors'
import type { companyActionSchema, sheetActionSchema } from './schemas'
import { refreshSheet } from './importer'
import {
  addLines, copySheet, fixOldImages, moveSheet, setSheetHidden, addStores, createPriceList, createSheet, deletePriceList, getCompany, getSheet, removeLine, removeStore,
  renamePriceList, setPrices, updateLine, updateStore,
} from './service'

export async function runCompanyAction(companyId: number, a: z.infer<typeof companyActionSchema>, ctx: DpCtx) {
  switch (a.action) {
    case 'add_stores': await addStores(companyId, [...a.customer_ids, ...(a.hq_customer_ids ?? [])], ctx, { hqIds: a.hq_customer_ids, priceListId: a.price_list_id ?? undefined }); break
    case 'update_store': await updateStore(companyId, a.customer_id, { role: a.role, price_list_id: a.price_list_id }, ctx); break
    case 'remove_store': await removeStore(companyId, a.customer_id, ctx); break
    case 'create_price_list': await createPriceList(companyId, a.name, ctx); break
    case 'rename_price_list': await renamePriceList(companyId, a.price_list_id, a.name, ctx); break
    case 'delete_price_list': await deletePriceList(companyId, a.price_list_id, ctx); break
    case 'create_sheet': return createSheet(companyId, { name: a.name, kind: a.kind, customer_ids: a.customer_ids }, ctx)
  }
  return getCompany(companyId)
}

export async function runSheetAction(sheetId: number, a: z.infer<typeof sheetActionSchema>, ctx: DpCtx) {
  switch (a.action) {
    case 'add_lines': return addLines(sheetId, a.items, ctx)
    case 'update_line': { const { line_id, name, quantity, freight, freight_maker, sort, restore, image, note, description } = a; await updateLine(line_id, { name, quantity, freight, freight_maker, sort, restore, image, note, description }, ctx, sheetId); break }
    case 'remove_line': await removeLine(a.line_id, ctx, sheetId); break
    case 'set_prices': return setPrices(sheetId, a.entries, ctx)
    case 'set_hidden': return setSheetHidden(sheetId, a.hidden, ctx)
    case 'refresh': return refreshSheet(sheetId, ctx)
    case 'fix_old_images': return fixOldImages(sheetId, ctx)
    case 'move': return moveSheet(sheetId, a.company_id, ctx)
    case 'copy': return copySheet(sheetId, { name: a.name, customer_ids: a.customer_ids }, ctx)
  }
  return getSheet(sheetId)
}
