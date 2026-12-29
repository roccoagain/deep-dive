// Builds the game and its wiki into dist, like `bun build ./index.html --minify`, and also takes the comments and spare spaces out of the
// shaders and the page, which that leaves alone.
import type { BunPlugin } from 'bun';

/** Shader source with nothing in it that only people need. Signs keep their spaces: `a - -b` must not become `a--b`. */
const squeeze = (s: string) =>
  s
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([{}()[\];,=*/<>?:&|!]) ?/g, '$1');

const shaders: BunPlugin = {
  name: 'shaders',
  setup(b) {
    b.onLoad({ filter: /[\\/]src[\\/]render\.ts$/ }, async ({ path }) => ({
      loader: 'ts',
      // every template string in that file is GLSL
      contents: (await Bun.file(path).text()).replace(/`[^`]*`/g, squeeze),
    }));
  },
};
const { outputs } = await Bun.build({
  entrypoints: ['./index.html', './wiki/index.html'],
  outdir: process.argv[2] ?? 'dist',
  minify: true,
  // what only `bun run dev` needs is left out
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [shaders],
});
for (const o of outputs)
  if (o.path.endsWith('.html')) await Bun.write(o.path, (await Bun.file(o.path).text()).replace(/\n\s+/g, '\n'));
