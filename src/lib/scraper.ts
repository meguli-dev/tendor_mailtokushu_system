import * as cheerio from 'cheerio'
import { SCRAPE_SELECTORS, SCRAPE_TIMEOUT_MS, YOKINAVI_BASE_URL, YOKINAVI_HOST, toCurrentYokinaviUrl } from './constants'

export interface ScrapedProduct {
  productName: string
  imageUrl: string
  productId: string | null
  /** 取得に使ったURL（旧ドメインで渡された場合は新ドメインに読み替えたもの） */
  productUrl: string
}

export async function scrapeProduct(productUrl: string): Promise<ScrapedProduct> {
  // 旧ドメイン（yo-ki-navi.com）のURLは新ドメインに読み替えてから取得する
  const normalizedUrl = toCurrentYokinaviUrl(productUrl.trim())
  const url = new URL(normalizedUrl)
  if (url.hostname !== YOKINAVI_HOST && url.hostname !== `www.${YOKINAVI_HOST}`) {
    throw new Error(`容器なび (${YOKINAVI_HOST}) のURLのみ対応しています`)
  }
  // www付きは証明書が合わないので付けずに取得する
  url.hostname = YOKINAVI_HOST
  url.protocol = 'https:'

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), SCRAPE_TIMEOUT_MS)

  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    })

    if (!response.ok) {
      throw new Error(`商品ページの取得に失敗しました: ${response.status}`)
    }

    const html = await response.text()
    const $ = cheerio.load(html)

    // Extract product name
    const productName = $(SCRAPE_SELECTORS.productTitle).first().text().trim()
    if (!productName) {
      throw new Error('商品名を取得できませんでした')
    }

    // Extract main product image
    const imageEl = $(SCRAPE_SELECTORS.mainImage).first()
    let imageUrl = imageEl.attr('src') || ''

    if (!imageUrl) {
      throw new Error('商品画像を取得できませんでした')
    }

    // Make absolute URL if relative
    if (imageUrl.startsWith('//')) {
      imageUrl = `https:${imageUrl}`
    } else if (imageUrl.startsWith('/')) {
      imageUrl = `${YOKINAVI_BASE_URL}${imageUrl}`
    } else if (!imageUrl.startsWith('http')) {
      imageUrl = `${YOKINAVI_BASE_URL}/${imageUrl}`
    }
    imageUrl = toCurrentYokinaviUrl(imageUrl)

    // Extract product ID from URL
    const productId = url.searchParams.get('id')

    return {
      productName,
      imageUrl,
      productId,
      productUrl: url.toString(),
    }
  } finally {
    clearTimeout(timeout)
  }
}
