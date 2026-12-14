import { withDp } from '@/lib/dp/api'
import { DpError } from '@/lib/dp/errors'
import { uploadToS3 } from '@/lib/s3'

const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

/** 商品の画像を業務ポータル側の置き場に上げて、URLを返す（このURLをBカートの商品に入れる） */
export async function POST(request: Request) {
  return withDp(async () => {
    const file = (await request.formData()).get('file') as File | null
    if (!file) throw new DpError('ファイルが指定されていません')
    if (!TYPES.includes(file.type)) throw new DpError('画像は JPEG・PNG・WebP・GIF のどれかにしてください')
    if (file.size > 5 * 1024 * 1024) throw new DpError('画像は5MBまでです')
    const { s3Url } = await uploadToS3(Buffer.from(await file.arrayBuffer()), file.name, file.type, 'product')
    return { url: s3Url }
  })
}
