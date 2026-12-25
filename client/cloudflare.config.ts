import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  accountId: '2c2828cf2e5a78d5f0a11ef25828007e',
  worker: {
    name: 'bankiq',
    entrypoint: './worker/index.ts',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*', '/sitemap.xml'],
    },
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true },
    },
    env: {
      SUPABASE_URL: bindings.secret(),
      SUPABASE_ANON_KEY: bindings.secret(),
      SUPABASE_SERVICE_ROLE_KEY: bindings.secret(),
      GEMINI_API_KEY: bindings.secret(),
      UPSTASH_REDIS_REST_URL: bindings.secret(),
      UPSTASH_REDIS_REST_TOKEN: bindings.secret(),
    },
  },
});
