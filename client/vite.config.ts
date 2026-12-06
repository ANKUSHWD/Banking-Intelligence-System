import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';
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
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      for (const file of ['robots.txt', 'sitemap.xml']) {
        const target = path.join(distDir, file);
        if (fs.existsSync(target)) {
          const updated = fs.readFileSync(target, 'utf8').replace(/https:\/\/bankiq\.in/g, cleanOrigin);
          fs.writeFileSync(target, updated, 'utf8');
        }
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, path.resolve(__dirname, '..'), '');
  const siteUrl = (env.VITE_SITE_URL || env.SITE_URL || 'https://bankiq.in').trim();
  const googleVerification = (env.VITE_GOOGLE_SITE_VERIFICATION || env.GOOGLE_SITE_VERIFICATION || '').trim();

  return {
    plugins: [react(), seoConfigPlugin(siteUrl, googleVerification)],
    envDir: '..',
    server: {
      port: 3000,
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
      proxy: {
        '/api': {
          target: 'http://localhost:5000',
          changeOrigin: true,
        },
      },
    },
    preview: {
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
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
  };
});
