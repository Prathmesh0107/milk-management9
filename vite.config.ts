import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
// Cache the built app shell only. Auth callbacks and all Supabase traffic stay out of Cache Storage.
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'milk-shell',
      apply: 'build',
      generateBundle(_, bundle) {
        const files = Object.keys(bundle)
          .filter((n) => /\.(js|css)$/.test(n))
          .map((n) => '/' + n);
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `
const name='milk-shell-'+${JSON.stringify(files.find((x) => x.includes('/index-') && x.endsWith('.js')) ?? files[0])};
const files=['/index.html',...${JSON.stringify(files)}];
self.addEventListener('install',e=>e.waitUntil(caches.open(name).then(c=>c.addAll(files))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('milk-shell-')&&k!==name).map(k=>caches.delete(k)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==location.origin||u.search)return;
 if(u.pathname==='/'||u.pathname==='/index.html')e.respondWith(fetch(e.request).catch(()=>caches.match('/index.html')));
 else if(files.includes(u.pathname))e.respondWith(caches.match(e.request).then(x=>x||fetch(e.request)));
});
`,
        });
      },
    },
  ],
  test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
