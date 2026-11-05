import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(site, '../..');
const webRequire = createRequire(resolve(root, 'apps/web/package.json'));
const { build } = await import(
  resolve(
    root,
    'node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/lib/main.js',
  )
);
const tailwindRequire = createRequire(
  webRequire.resolve('@tailwindcss/postcss'),
);
const postcss = tailwindRequire('postcss');
const tailwind = webRequire('@tailwindcss/postcss');
await build({
  entryPoints: [resolve(site, 'src/inboxDemo.tsx')],
  outfile: resolve(site, 'dist/inbox.js'),
  bundle: true,
  minify: true,
  format: 'iife',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: {
    'radix-ui': resolve(root, 'apps/web/node_modules/radix-ui'),
    react: resolve(root, 'apps/web/node_modules/react'),
    'react-dom': resolve(root, 'apps/web/node_modules/react-dom'),
  },
  logLevel: 'warning',
});
const file = resolve(site, 'src/inbox.css');
const css = await postcss([tailwind({ base: root, optimize: true })]).process(
  await readFile(file, 'utf8'),
  { from: file, to: resolve(site, 'dist/inbox.css') },
);
await writeFile(resolve(site, 'dist/inbox.css'), css.css);
console.log(
  'Bundled production MentionRow/MentionDetail and app CSS for the isolated sample inbox.',
);
