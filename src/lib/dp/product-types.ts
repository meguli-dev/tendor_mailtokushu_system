// 通常商品の登録で、画面とサーバーの両方が使う型（サーバー専用の物は置かない）

export interface DraftSet {
  key: string                 // 画面で行を見分ける印
  name: string                // 通常セットの名前（例: 【ケース】　BF-362　ホワイト　（本体））
  quantity: number | null     // 入数
  maker_code: string          // 仕入先コード（番号だけ。例: 163091-3）
  unit_price: number | null   // 1個あたり・税抜
  tax_type_id: 1 | 2          // 1 = 10% / 2 = 8%
  bcart_set_id?: number | null
}

export interface DraftData {
  maker: string
  category_id: number | null
  size: string
  sozai: string
  heat: string                // 耐熱・レンジ
  image: string               // メイン画像のURL
  sub_images: Array<{ image: string; caption: string }>
  sets: DraftSet[]
}

export const emptyDraftData = (): DraftData => ({ maker: '', category_id: null, size: '', sozai: '', heat: '', image: '', sub_images: [], sets: [] })

export type DraftStatus = 'draft' | 'registered' | 'published'
export const DRAFT_STATUS_LABEL: Record<DraftStatus, string> = { draft: '下書き', registered: 'Bカートに登録済み（非表示）', published: '公開中' }

export interface ProductDraft {
  id: number; name: string; data: DraftData
  bcart_product_id: number | null; registered_at: string | null; published_at: string | null
  status: DraftStatus; updated_at: string
}

export interface ProductPlan {
  token: string
  problems: string[]          // これがあると登録できない
  warnings: string[]
  test_mode: boolean          // 試験中：決めた会員にだけ見える形で作る
  visible_customer_ids: number[]
  product: { name: string; maker: string; category: string; image: string; sub_images: number; exists: boolean }
  sets: Array<{ name: string; quantity: number; unit_price: number; pack_ex: number; pack_in: number; maker_code: string; tax: number; exists: boolean }>
  duplicates: Array<{ product_id: number; product_name: string }>
}
