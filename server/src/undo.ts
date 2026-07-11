/**
 * undo.ts
 *
 * Ring buffer of full show-state snapshots taken immediately before each
 * destructive operation (deletes, preset overwrites, show import). Popping
 * restores the entire show state — simple, reliable, no inverse-op logic.
 *
 * Snapshots are deep-cloned: the engines mutate their objects in place
 * (Object.assign on events, direct field writes on cues/groups), so a
 * shallow copy would silently rot as the live state keeps changing.
 *
 * Memory: 20 × ShowState. With a large imported profile library this can
 * reach a few MB — fine for a long-running server process.
 */

import { ShowState } from '@lites/shared';

export interface UndoEntry {
  /** Human label of the operation this snapshot precedes, e.g. 'delete fixture "Wash 1"' */
  label: string;
  state: ShowState;
}

const LIMIT = 20;

export class UndoManager {
  private stack: UndoEntry[] = [];

  /** Snapshot `state` as the point to return to when undoing `label`. */
  push(label: string, state: ShowState): void {
    this.stack.push({ label, state: structuredClone(state) });
    if (this.stack.length > LIMIT) this.stack.shift();
  }

  pop(): UndoEntry | undefined {
    return this.stack.pop();
  }

  peekLabel(): string | null {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1].label : null;
  }

  get available(): boolean {
    return this.stack.length > 0;
  }
}
