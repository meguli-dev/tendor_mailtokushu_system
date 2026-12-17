/** 価格の予約の形と、表（CSV）の読み書き。画面からも使う（サーバー専用のものは置かない） */
export interface ReserveWhen { date: string; hour: number }
export type ReserveTarget =
  | { kind: 'set'; set_id: number }
  | { kind: 'page'; company_id: number; key: string; price_list_id: number }
  | { kind: 'line'; line_id: number; price_list_id: number }
  | { kind: 'cost'; cost_id: number }
export interface ReserveInput { target: ReserveTarget; unit_price: number; when: ReserveWhen | 'now' }
export interface ReserveCheck {
  index: number; ok: boolean; error: string | null; warning: string | null; kind: 'page' | 'regular' | 'cost'
  name: string; place: string; group_name: string; quantity: number | null; before_price: number | null; unit_price: number; run_at: string | null
  same_price: boolean
  /** 同じ日時の予約がもうあるとき、その価格（置き換わる） */
  replaces: number | null
  others: Array<{ run_at: string; unit_price: number }>
}

export const BULK_HEADER = ['ID', '種類', 'ページグループ・商品', 'セット名', '入数', '価格グループ', 'いまの単価', '新しい単価']

/** 表のID（S=通常セット / L=専用商品 / C=卸価格）を、予約の対象に直す */
export function targetOfId(id: string): ReserveTarget | null {
  const s = id.normalize('NFKC').trim().toUpperCase()
  let m = /^S(\d+)$/.exec(s)
  if (m) return { kind: 'set', set_id: Number(m[1]) }
  m = /^C(\d+)$/.exec(s)
  if (m) return { kind: 'cost', cost_id: Number(m[1]) }
  m = /^L(\d+)-(\d+)$/.exec(s)
  return m ? { kind: 'line', line_id: Number(m[1]), price_list_id: Number(m[2]) } : null
}

const cell = (v: unknown) => {
  const s = String(v ?? '')
  // 表計算ソフトで式として動かないようにする
  const safe = /^[=+\-@\t]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
export const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'

/** CSV でも、表計算ソフトからの貼り付け（タブ区切り）でも読む */
export function parseTable(text: string): string[][] {
  const src = text.replace(/^﻿/, '')
  const sep = src.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ','
  const rows: string[][] = []
  let row: string[] = [], cur = '', quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++ } else quoted = false } else cur += c
    } else if (c === '"' && cur === '') quoted = true
    else if (c === sep) { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = [] }
    else cur += c
  }
  if (cur || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim()))
}

export interface BulkInput { id: string; target: ReserveTarget; unit_price: number; place: string; kind: string; name: string }
/** 戻してもらった表から、「新しい単価」が入っている分だけを取り出す */
export function readBulk(text: string): { items: BulkInput[]; errors: string[]; blank: number } {
  const rows = parseTable(text)
  const errors: string[] = []
  const head = rows[0]?.map((x) => x.trim()) ?? []
  const iId = head.indexOf('ID'), iNew = head.indexOf('新しい単価'), iPlace = head.indexOf('ページグループ・商品'), iKind = head.indexOf('種類'), iName = head.indexOf('セット名')
  if (iId < 0 || iNew < 0) return { items: [], errors: ['1行目に「ID」と「新しい単価」の見出しが必要です。ここからダウンロードした表を使ってください'], blank: 0 }
  const items: BulkInput[] = []
  let blank = 0
  rows.slice(1).forEach((r, n) => {
    const raw = (r[iNew] ?? '').normalize('NFKC').replace(/[,円¥\\\s]/g, '')
    if (!raw) { blank++; return }
    const target = targetOfId(r[iId] ?? '')
    if (!target) { errors.push(`${n + 2}行目: IDが読めません（${r[iId] ?? ''}）`); return }
    const price = Number(raw)
    if (!Number.isFinite(price) || price <= 0) { errors.push(`${n + 2}行目: 新しい単価が数字ではありません（${r[iNew]}）`); return }
    items.push({ id: r[iId].trim(), target, unit_price: price, place: (r[iPlace] ?? '').trim(), kind: (r[iKind] ?? '').trim(), name: (r[iName] ?? '').trim() })
  })
  return { items, errors, blank }
}
