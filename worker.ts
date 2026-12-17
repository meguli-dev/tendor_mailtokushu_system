// Cloudflare 版の入口：OpenNext の Worker に、Cron（Vercel の crons の代わり）を足す
// @ts-ignore ビルドで作られる
import handler from "./.open-next/worker.js";

type Env = { CRON_SECRET?: string; WORKER_SELF_REFERENCE: { fetch(req: Request): Promise<Response> } };

// wrangler.jsonc・wrangler.prod.jsonc の triggers.crons と対応（UTC）
const CRON_ROUTES: Record<string, string> = {
  // 毎朝6時（JST）：容器ナビの会員・配送先を読み、新しい会員を確認待ちに入れて知らせる
  "0 21 * * *": "/api/cron/org-sync",
  // 毎朝6時15分（本番）・6時35分（ステージング）：商品セットを読み直し、容器ナビの管理画面で変えられた価格を見つける。Bカートの回数制限は共通なので、時間をずらす
  "15 21 * * *": "/api/cron/catalog",
  "35 21 * * *": "/api/cron/catalog",
  // 1時間ごと：価格の予約を入れ、価格が変わったことを知らせる
  "0 * * * *": "/api/cron/hourly",
  // SFA（朝のまとめ・Chatwork取込・LINE）は12/13に外した。メール配信を使い始めるときは mail-dispatch をここと wrangler.jsonc に追加する
};

const LIMIT_MS = 13 * 60_000; // 定期実行は15分まで

async function run(path: string, env: Env) {
  const start = Date.now();
  // 予約が多いときは、残りがなくなるまで続けて呼ぶ（残った分は次の時間に回る）
  for (let i = 0; i < 400; i++) {
    const r = await env.WORKER_SELF_REFERENCE.fetch(
      new Request(`https://internal${path}`, { headers: { Authorization: `Bearer ${env.CRON_SECRET ?? ""}` } }),
    );
    const text = await r.text();
    console.log("[cron]", path, r.status, text.slice(0, 300));
    let left = 0;
    try { left = Number((JSON.parse(text) as { remaining?: number }).remaining ?? 0); } catch { /* JSON でないときは終わり */ }
    if (!r.ok || !left || Date.now() - start > LIMIT_MS) return;
  }
}

export default {
  fetch: handler.fetch,
  async scheduled(event: { cron: string }, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const path = CRON_ROUTES[event.cron];
    if (path) ctx.waitUntil(run(path, env));
  },
};

// @ts-ignore ビルドで作られる
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
