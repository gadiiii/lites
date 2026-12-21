import type { DMXOutput } from '../src/output/DMXOutput.js';
import type { ShowState } from '@lites/shared';
import { DmxEngine } from '../src/dmxEngine.js';
import { Patch } from '../src/patch.js';

/** Output driver that records every frame it is handed. */
export class CaptureOutput implements DMXOutput {
  frames: Uint8Array[] = [];
  async open(): Promise<void> {}
  send(universe: Uint8Array): void { this.frames.push(Uint8Array.from(universe)); }
  close(): void {}
  get last(): Uint8Array { return this.frames[this.frames.length - 1]; }
}

/** Minimal show: an RGB+dimmer par at 1, an RGB-only bar at 10, a moving head at 20. */
export function makeShow(): ShowState {
  return {
    schemaVersion: 1,
    profiles: {
      RGBD: { id: 'RGBD', name: 'RGB+D', channelCount: 4, params: { dimmer: 0, red: 1, green: 2, blue: 3 } },
      RGB: { id: 'RGB', name: 'RGB', channelCount: 3, params: { red: 0, green: 1, blue: 2 } },
      MH: { id: 'MH', name: 'Mover', channelCount: 4, params: { pan: 0, tilt: 1, dimmer: 2, gobo: 3 } },
    },
    fixtures: {
      par: { id: 'par', name: 'Par', address: 1, profileId: 'RGBD' },
      bar: { id: 'bar', name: 'Bar', address: 10, profileId: 'RGB' },
      mh: { id: 'mh', name: 'Mover', address: 20, profileId: 'MH' },
    },
    fixtureParams: {
      par: { dimmer: 255, red: 255, green: 0, blue: 0 } as any,
      bar: { red: 0, green: 200, blue: 0 } as any,
      mh: { pan: 128, tilt: 64, dimmer: 200, gobo: 10 } as any,
    },
    fixturePositions: {},
    blackout: false,
    masterDimmer: 255,
    groups: {},
    presets: {},
    effectTemplates: [],
    effectInstances: [],
    cuelists: {},
    cuelistPlayback: {},
  } as unknown as ShowState;
}

export function makeRig(show: ShowState = makeShow()) {
  const out = new CaptureOutput();
  const engine = new DmxEngine(40, out);
  const patch = new Patch(engine);
  patch.init(show);
  return { out, engine, patch };
}
