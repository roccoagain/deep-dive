// Plays many runs at once, one on each core.
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import type { Job, Result } from './play';

export async function playAll(root: string, jobs: Job[]): Promise<Result[]> {
  const done: Result[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(cpus().length, jobs.length) }, async () => {
      let mine = -1;
      const w = Bun.spawn(['bun', `${import.meta.dir}/play.ts`, resolve(root)], {
        stdio: ['ignore', 'inherit', 'inherit'],
        ipc(m: Result | 'ready', w) {
          if (m !== 'ready') done[mine] = m;
          mine = next++;
          if (mine < jobs.length) w.send(jobs[mine]);
          else w.kill();
        },
      });
      await w.exited;
    }),
  );
  for (let i = 0; i < jobs.length; i++) if (!done[i]) throw new Error(`run ${i} never came back`);
  return done;
}
