/** 専用ページ 画面APIの共通処理（ログイン中のメンバーを操作者にする） */
import { NextResponse } from 'next/server'
import { ZodError, type ZodType } from 'zod'
import { requireMember, MemberAuthError, type Member } from '@/lib/members/member'
import { BcartError } from './bcart'
import { DpError, type DpCtx } from './errors'

export const ctxOf = (m: Member, via: DpCtx['via'] = 'screen'): DpCtx => ({ memberId: m.id, memberName: m.name, role: m.role, via })

export function dpErrorResponse(e: unknown) {
  if (e instanceof DpError || e instanceof MemberAuthError) return NextResponse.json({ error: e.message }, { status: e.status })
  if (e instanceof ZodError) return NextResponse.json({ error: e.issues[0]?.message ?? '入力が不正です' }, { status: 400 })
  if (e instanceof BcartError) return NextResponse.json({ error: e.message }, { status: 502 })
  console.error('[dp api]', e)
  return NextResponse.json({ error: e instanceof Error ? e.message : '処理に失敗しました' }, { status: 500 })
}

export async function withDp(fn: (ctx: DpCtx) => Promise<unknown>, opts: { admin?: boolean } = {}) {
  try {
    const m = await requireMember()
    if (opts.admin && m.role !== 'admin') throw new DpError('この操作は管理者のみ可能です', 403)
    const result = await fn(ctxOf(m))
    return result instanceof Response ? result : NextResponse.json(result ?? { ok: true })
  } catch (e) {
    return dpErrorResponse(e)
  }
}

export async function body<T>(request: Request, schema: ZodType<T>): Promise<T> {
  return schema.parse(await request.json().catch(() => ({})))
}

export const idOf = (v: string) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0) throw new DpError('IDが不正です')
  return n
}
