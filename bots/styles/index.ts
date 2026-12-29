// Every diver's styles. The first of each is how the diver is meant to be played; the others go against that on purpose.
import type { ClassId } from '../../src/types';
import type { Styles } from '../style';
import { anchor } from './anchor';
import { brood } from './brood';
import { flare } from './flare';
import { mako } from './mako';
import { marlin } from './marlin';
import { plume } from './plume';
import { riveter } from './riveter';

export const STYLES: Record<ClassId, Styles> = { riveter, anchor, plume, marlin, brood, mako, flare };
/** Not a style but the brain crewmates use, as a point of comparison. */
export const CREW = 'crew';
export const intended = (c: ClassId) => Object.keys(STYLES[c])[0]!;
