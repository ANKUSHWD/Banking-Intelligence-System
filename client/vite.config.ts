import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';

function seoConfigPlugin(siteUrl: string, googleVerification: string): Plugin {
  const cleanOrigin = siteUrl.replace(/\/+$/, '');
  return {
    name: 'bankiq-seo-config',
    transformIndexHtml(html) {
      let out = html.replace(/https:\/\/bankiq\.in/g, cleanOrigin);
      if (googleVerification) {
        const escaped = googleVerification.replace(/"/g, '&quot;');
        out = out.replace(
          '</head>',
          `  <meta name="google-site-verification" content="${escaped}" />\n  </head>`
        );
      }
      return out;
    },
    writeBundle(options) {
      const outDir = options.dir || path.resolve(__dirname, 'dist');
      for (const file of ['robots.txt', 'sitemap.xml']) {
        const target = path.join(outDir, file);
        if (fs.existsSync(target)) {
          const updated = fs.readFileSync(target, 'utf8').replace(/https:\/\/bankiq\.in/g, cleanOrigin);
          fs.writeFileSync(target, updated, 'utf8');
        }
      }
    },
  };
}

function workerStubsPlugin(): Plugin {
  const pdfStub = path.resolve(__dirname, 'worker/pdf-parser.stub.ts');
  const conceptnetStub = path.resolve(__dirname, 'worker/conceptnet.stub.ts');
  return {
    name: 'bankiq-worker-stubs',
    enforce: 'pre',
    resolveId(source) {
      if (this.environment?.name === 'client') return null;
      if (
        source.endsWith('/pdf-parser.service.js') ||
        source.endsWith('/pdf-parser.service.ts') ||
        source === './pdf-parser.service.js'
      ) {
        return pdfStub;
      }
      if (
        source.endsWith('/conceptnet.service.js') ||
        source.endsWith('/conceptnet.service.ts') ||
        source === './conceptnet.service.js'
      ) {
        return conceptnetStub;
      }
      return null;
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, '..'), '');
  const siteUrl = (env.VITE_SITE_URL || env.SITE_URL || 'https://bankiq.in').trim();
  const googleVerification = (env.VITE_GOOGLE_SITE_VERIFICATION || env.GOOGLE_SITE_VERIFICATION || '').trim();

  return {
    plugins: [workerStubsPlugin(), react(), cloudflare(), seoConfigPlugin(siteUrl, googleVerification)],
    envDir: '..',
    server: {
      port: 3000,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
    preview: {
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
    environments: {
      client: {
        build: {
          rollupOptions: {
            output: {
              manualChunks: {
                'vendor-react': ['react', 'react-dom'],
                'vendor-supabase': ['@supabase/supabase-js'],
                'vendor-icons': ['lucide-react'],
              },
            },
          },
        },
      },
    },
  };
});
