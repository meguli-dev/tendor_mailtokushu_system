/**
 * 生成画像の保存形式
 *   JPEG（品質80）にそろえる。WebPは従来版Outlookで表示されないためメルマガでは使わない
 *   PNGのままだとメール・特集ページで容量が大きすぎるため（2026-11 テンドール指摘）
 *   gpt-image は 1024x1024 / 1536x1024 / 1024x1536 でしか出せないので、画面で選んだサイズに
 *   中央基準で縮小・切り抜きして保存する（ワイド1200x628は1536x1024の上下を切り落とす）
 *
 * Cloudflare 版は Cloudflare Images（IMAGES バインディング）で変換する。
 *   変換に失敗しても生成は止めず、gpt-image が出したJPEGをそのまま保存する。
 */
export const BANNER_OUTPUT_FORMAT = 'jpeg'
export const BANNER_JPEG_QUALITY = 80

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

// Cloudflare 版：sharp の代わりに Cloudflare Images のバインディング（IMAGES）で縮小・JPEG変換する
type ImagesBinding = {
  input(s: ReadableStream): {
    transform(t: { width?: number; height?: number; fit?: string; gravity?: string }): ReturnType<ImagesBinding['input']>
    output(o: { format: string; quality?: number }): Promise<{ response(): Response }>
  }
  info(s: ReadableStream): Promise<{ width?: number; height?: number; format?: string }>
}

async function images(): Promise<ImagesBinding> {
  const { getCloudflareContext } = await import('@opennextjs/cloudflare')
  const b = (getCloudflareContext().env as unknown as { IMAGES?: ImagesBinding }).IMAGES
  if (!b) throw new Error('IMAGES バインディングがない')
  return b
}

const streamOf = (buf: Uint8Array) => new Response(new Blob([new Uint8Array(buf)])).body as ReadableStream

/** 生成結果（base64）を保存用のJPEGにする。size があればそのサイズに縮小・切り抜く */
export async function toBannerFile(
  result: { imageData: string; mimeType: string },
  size?: { width: number; height: number } | null,
): Promise<{ buffer: Buffer; mimeType: string; ext: string; resized: boolean }> {
  const input = Buffer.from(result.imageData, 'base64')
  try {
    let img = (await images()).input(streamOf(input))
    if (size?.width && size?.height) img = img.transform({ width: size.width, height: size.height, fit: 'cover', gravity: 'center' })
    const out = await img.output({ format: 'image/jpeg', quality: BANNER_JPEG_QUALITY })
    const buffer = Buffer.from(await out.response().arrayBuffer())
    return { buffer, mimeType: 'image/jpeg', ext: 'jpg', resized: !!size }
  } catch (e) {
    console.error('[image-format] 縮小・JPEG変換に失敗。生成画像をそのまま保存します', e)
    const mimeType = EXT[result.mimeType] ? result.mimeType : 'image/jpeg'
    return { buffer: input, mimeType, ext: EXT[mimeType], resized: false }
  }
}

/** 画像URLの縦横サイズ（修正時に元画像と同じサイズへ戻すため）。取れなければ null */
export async function imageSizeOf(url: string): Promise<{ width: number; height: number } | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const meta = await (await images()).info(streamOf(new Uint8Array(await res.arrayBuffer())))
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null
  } catch {
    return null
  }
}
