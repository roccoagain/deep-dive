import { expect, test } from 'bun:test';
import { Sim, ZONE_R } from '../src/sim';

test('whatever shows a padlock cannot be opened, and only while the beacon charges', () => {
  const S = new Sim({ cls: 'riveter', diff: 'open', seed: 3 }),
    B = S.map.beacon,
    t = S.things.find(t => t.kind === 'chest')!,
    stand = (d: number) => {
      t.x = S.me.x = B.x + d;
      t.z = S.me.z = B.z;
      S.near();
    };
  S.me.gold = 1e5;
  expect(S.shut(t)).toBe(false);
  S.beacon.state = 'charging';
  stand(ZONE_R - 1);
  expect(S.shut(t)).toBe(false);
  stand(ZONE_R + 1);
  expect(S.shut(t)).toBe(true);
  expect(S.shut(S.things[0]!)).toBe(false); // the beacon
  S.open(t, 0);
  expect(t.used).toBeFalsy();
  S.beacon.state = 'done';
  S.near();
  expect(S.shut(t)).toBe(false);
  S.open(t, 0);
  expect(t.used).toBe(true);
});
