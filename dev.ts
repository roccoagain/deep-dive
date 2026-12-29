// Serves the game while working on it, and keeps an overview of every dive played here in dives/dives.jsonl, one a line. The
// published game sends nothing anywhere. `bun run bots mine` sums them up.
import { appendFileSync, mkdirSync } from 'node:fs';
import index from './index.html';
import wiki from './wiki/index.html';

const DIR = process.env.DIVES ?? `${import.meta.dir}/dives`;
/** The commit being played, with a + when there are changes on top. */
const version = () => {
  const git = (...a: string[]) => Bun.spawnSync(['git', ...a], { cwd: import.meta.dir }).stdout.toString().trim();
  return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', 'src') ? '+' : '');
};
const server = Bun.serve({
  hostname: 'localhost',
  port: +(process.env.PORT ?? 3000),
  development: true,
  routes: {
    '/': index,
    '/wiki/': wiki,
    '/wiki': Response.redirect('/wiki/'),
    '/dives': {
      async POST(req, server) {
        // only the game itself: any page open in the browser could send something here
        if (req.headers.get('origin') !== server.url.origin) return new Response(null, { status: 403 });
        const text = await req.text();
        if (text.length > 1e6) return new Response(null, { status: 413 });
        let dive: Record<string, unknown>;
        try {
          dive = JSON.parse(text);
        } catch {
          return new Response(null, { status: 400 });
        }
        if (typeof dive?.id !== 'string') return new Response(null, { status: 400 });
        mkdirSync(DIR, { recursive: true });
        const more = 'note' in dive ? {} : { at: new Date().toISOString(), version: version() };
        appendFileSync(`${DIR}/dives.jsonl`, JSON.stringify({ ...dive, ...more }) + '\n');
        return new Response(null, { status: 204 });
      },
    },
  },
});
console.log(`Deep Dive is at ${server.url}\nDives are kept in ${DIR}/dives.jsonl`);
