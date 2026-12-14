// 専用ページ（Bカートのお客様別の専用ページ）の定数。クライアントからも読むためサーバー専用の物は置かない

/** 専用ページの種類 → Bカートのカテゴリ */
export const SHEET_KINDS = {
  page: { label: '専用ページ', categoryId: 262, note: '通常の商品もあわせて買える' },
  order_page: { label: '専用発注ページ', categoryId: 1326, note: 'このページグループの商品だけを見せる' },
} as const
export type SheetKind = keyof typeof SHEET_KINDS
export const DEDICATED_CATEGORY_IDS: number[] = [262, 1326]

/** 新しく作る専用ページ（Bカートの商品）の既定値。既存の専用ページ 424件の多数派に合わせた */
export const NEW_PAGE_DEFAULTS = {
  view_group_filter: '非会員,通常会員,1,2,3,4,5,6,10',
  image: '/images/side/kobetukakaku_list.jpg',
  flag: '表示',
} as const

/** 送料別の行のセット名に付ける印 */
export const FREIGHT_SEPARATE_MARK = '※運賃別途計算'

export const FREIGHT_LABEL = { included: '送料込み', separate: '送料別' } as const
export type Freight = keyof typeof FREIGHT_LABEL
