// Cloudflare 版の入口：OpenNext の Worker に、Cron（Vercel の crons の代わり）を足す
// @ts-ignore ビルドで作られる
import handler from "./.open-next/worker.js";

type Env = { CRON_SECRET?: string; WORKER_SELF_REFERENCE: { fetch(req: Request): Promise<Response> } };

// wrangler.jsonc の triggers.crons と対応（UTC）
const CRON_ROUTES: Record<string, string> = {
  // 毎朝6時（JST）：容器ナビの会員・配送先を読み、新しい会員を確認待ちに入れて知らせる
  "0 21 * * *": "/api/cron/org-sync",
  // SFA（朝のまとめ・Chatwork取込・LINE）は12/13に外した。メール配信を使い始めるときは mail-dispatch をここと wrangler.jsonc に追加する
};

export default {
  fetch: handler.fetch,
  async scheduled(event: { cron: string }, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const path = CRON_ROUTES[event.cron];
    if (!path) return;
    ctx.waitUntil(
      env.WORKER_SELF_REFERENCE.fetch(
        new Request(`https://internal${path}`, { headers: { Authorization: `Bearer ${env.CRON_SECRET ?? ""}` } }),
      ).then(async (r) => console.log("[cron]", path, r.status, (await r.text()).slice(0, 300))),
    );
  },
};

// @ts-ignore ビルドで作られる
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";
