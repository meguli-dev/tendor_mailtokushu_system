// Worker の中で D1 を supabase-js と同じ書き方で使う（Cloudflare 版）
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createExecutor, createPgrstClient, d1Runner } from './index.mjs'
import { rpc, afterWrite } from './rpc.mjs'
import meta from './meta.json'

type D1Like = Parameters<typeof d1Runner>[0]

export function getD1(): D1Like {
  const { env } = getCloudflareContext()
  const db = (env as unknown as { DB?: D1Like }).DB
  if (!db) throw new Error('D1 のバインディング DB がない')
  return db
}

export function d1Execute(spec: Record<string, unknown>) {
  const ex = createExecutor({ runner: d1Runner(getD1()), meta, tablePrefix: { youkinavi: 'youkinavi_' }, rpc, afterWrite })
  return ex.execute(spec)
}

/** SQL を直接流す（ログインの人の引き当てなど、互換層を通さない小さな処理用） */
export async function d1All<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await d1Runner(getD1()).all(sql, params)) as T[]
}

/** SQL をまとめて流す（1つのトランザクション。1文のバインドは100個まで） */
export async function d1Batch(statements: Array<{ sql: string; params?: unknown[] }>, chunk = 50): Promise<void> {
  const runner = d1Runner(getD1())
  for (let i = 0; i < statements.length; i += chunk) {
    await runner.batch(statements.slice(i, i + chunk).map((s) => ({ sql: s.sql, params: s.params ?? [] })))
  }
}

// auth は呼び出し側で差し込む（supabase/server.ts・admin.ts）
export function createD1Client(auth: unknown): SupabaseClient {
  return createPgrstClient((spec: Record<string, unknown>) => d1Execute(spec), { auth }) as unknown as SupabaseClient
}
