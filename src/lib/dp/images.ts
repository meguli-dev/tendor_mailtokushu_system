/**
 * 専用ページの商品画像（クライアントからも使う。サーバー専用の物は置かない）
 *
 * Bカートの画像は商品（ページ）にしか付かない。専用ページでは、セットの説明欄に
 *   <div class="set">
 *   <img src="/uploads/images/…">
 *   </div>
 * と書いて、行ごとに写真を出している（2026-12 時点で専用ページのセット 1,785件）
 * 画像ファイルはBカートにあるものを使い回す（APIでアップロードはできない）
 */

export const SHOP_ORIGIN = 'https://youki-navi.com'
/** 自社ショップの絶対URL（旧ドメイン yo-ki-navi.com を含む）。パスにそろえる。旧ドメインは今は画像が出ない */
const OWN_ORIGIN = /^https?:\/\/(?:www\.)?(?:youki-navi|yo-ki-navi)\.com(?=\/)/i
/** 「画像なし」の代わりに置いている画像。候補に出さない */
export const isPlaceholder = (p: string) => /\/sp\/non\.(?:jpe?g|png|gif)$/i.test(p)

/** 商品の画像欄のパス（/images/…）はショップでは /uploads/images/… で配信される */
export function shopPath(p: string): string {
  const s = p.trim().replace(OWN_ORIGIN, '')
  if (/^https?:\/\//.test(s)) return s
  if (s.startsWith('/uploads/')) return s
  if (s.startsWith('/images/')) return `/uploads${s}`
  return s.startsWith('/') ? s : `/${s}`
}

export const imageUrl = (p: string) => (/^https?:\/\//.test(p) ? p : SHOP_ORIGIN + shopPath(p))

/** 旧ドメイン（yo-ki-navi.com）の絶対URLで書いた画像・リンク。ドメイン移行後は表示されない */
const OLD_DOMAIN_ATTR = /\b(src|href)=(["'])https?:\/\/(?:www\.)?yo-ki-navi\.com\//gi
export const hasOldDomain = (html: string | null | undefined) => new RegExp(OLD_DOMAIN_ATTR.source, 'i').test(html ?? '')
/** 旧ドメインの絶対URLをパス（/uploads/…）に直す。どちらのドメインでも表示される */
export const fixOldDomain = (html: string) => html.replace(OLD_DOMAIN_ATTR, '$1=$2/')

/** 説明欄の中の画像（src） */
export function imagesIn(html: string | null | undefined): string[] {
  return [...(html ?? '').matchAll(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1])
}

const STD_BLOCK = /<div class="set">\s*<img\b[^>]*>\s*<\/div>/i
const block = (path: string) => `<div class="set">\n<img src="${shopPath(path).replace(/"/g, '&quot;')}">\n</div>`

/** 説明欄の画像を差し替える（無ければ末尾に追加）。画像以外の文章はそのまま残す */
export function withImage(html: string | null | undefined, path: string): string {
  const desc = html ?? ''
  if (STD_BLOCK.test(desc)) return desc.replace(STD_BLOCK, block(path))
  const old = imagesIn(desc)[0]
  if (old) return desc.split(old).join(shopPath(path))   // 拡大表示（<a href>）も同じファイルなら一緒に替わる
  return desc.trim() ? `${desc.replace(/\s+$/, '')}\n${block(path)}` : block(path)
}

/** 説明欄から画像を外す。画像以外の文章は残す */
export function withoutImage(html: string | null | undefined): string {
  return (html ?? '')
    .replace(new RegExp(STD_BLOCK.source, 'gi'), '')
    .replace(/<a\b[^>]*>\s*<img\b[^>]*>\s*<\/a>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n').trim()
}
