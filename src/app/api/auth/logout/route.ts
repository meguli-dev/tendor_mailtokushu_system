import { SESSION_COOKIE, accessEmail } from '@/lib/auth/session'
import { cookies, headers } from 'next/headers'
import { NextResponse } from 'next/server'

export async function POST() {
  ;(await cookies()).delete(SESSION_COOKIE)
  // Cloudflare Access が前に付いているあいだは、そちらの認証も切る必要がある
  const access = !!(await accessEmail((await headers()).get('cf-access-jwt-assertion')))
  return NextResponse.json({ success: true, access })
}
