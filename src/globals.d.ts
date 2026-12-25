// Hooks that outside tools may set or read. The game runs without any of them.
import type { Input } from './types';
import type { Sim } from './sim';

/** The part of Claude's page bridge that keeps records with the player's account. */
interface RecordsDoc {
  get(): Promise<{ exists: boolean; data(): unknown; metadata?: { fromCache?: boolean } }>;
  set(v: unknown): Promise<unknown>;
}
interface ClaudeBridge {
  use?(what: 'db'): Promise<{ doc(path: string): RecordsDoc } | undefined>;
  use?(what: 'user'): Promise<{ id(): Promise<string | undefined> } | undefined>;
}
declare global {
  /** Set by a screenshot tool: keeps the frame readable and never pauses on blur. */
  var __SHOT: boolean | undefined;
  /** Plays the game in place of the player. */
  var __auto: ((S: Sim, I: Input) => void) | undefined;
  /** For poking at a running game from the console. */
  var __game: object | undefined;
  interface Window {
    claude?: ClaudeBridge;
    webkitAudioContext?: typeof AudioContext;
  }
}
