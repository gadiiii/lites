import { describe, it, expect, vi } from 'vitest';
import dgram from 'dgram';
import { resolveUniverseRoutes, usedUniverses, type OutputDriverConfig } from '@lites/shared';
import { OutputRouter } from '../src/output/OutputRouter.js';
import type { DMXOutput } from '../src/output/DMXOutput.js';
import { ArtNetOutput } from '../src/output/ArtNetOutput.js';
import { DmxEngine } from '../src/dmxEngine.js';
import { Patch } from '../src/patch.js';
import { CaptureOutput, makeRig, makeShow } from './helpers.js';

const U2 = 512;

/** The standard test show with a second par on universe 2, at the same address as the first. */
function twoUniverseShow() {
  const show = makeShow();
  show.fixtures.par2 = { id: 'par2', name: 'Par 2', address: 1, universe: 2, profileId: 'RGBD' };
  show.fixtureParams.par2 = { dimmer: 100, red: 0, green: 0, blue: 50 } as any;
  return show;
}

describe('patching across universes', () => {
  it('keeps the same address on two universes independent', () => {
    const { engine, patch } = makeRig(twoUniverseShow());
    expect(Array.from(engine.universe.slice(0, 4))).toEqual([255, 255, 0, 0]);
    expect(Array.from(engine.universe.slice(U2, U2 + 4))).toEqual([100, 0, 0, 50]);
    expect(patch.checkAddressConflict(1, 4, 'par2', 2)).toEqual([]);
    expect(patch.checkAddressConflict(1, 4, undefined, 2).map((c) => c.fixtureId)).toEqual(['par2']);
  });

  it('never spills past channel 512 into the next universe', () => {
    const { engine, patch } = makeRig();
    const f = patch.addFixture('Edge', 511, 'RGBD')!;
    patch.applyFixtureParams(f.id, { dimmer: 1, red: 2, green: 3, blue: 4 });
    expect(Array.from(engine.universe.slice(510, 516))).toEqual([1, 2, 0, 0, 0, 0]);
  });

  it('moving a fixture to another universe clears its old channels', () => {
    const { engine, patch } = makeRig();
    patch.updateFixture('par', { universe: 3 });
    expect(Array.from(engine.universe.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(engine.universe.slice(1024, 1028))).toEqual([255, 255, 0, 0]);
    expect(patch.getUniverses()).toEqual([1, 3]);
  });

  it('applies master, blackout and effects on every universe', () => {
    const { engine, patch } = makeRig(twoUniverseShow());
    engine.registerOverlayProcessor(() => patch.writeRawParam('par2', 'red', 77));
    engine.setMasterDimmer(128);
    let f = engine.renderFrame(0);
    expect([f[0], f[U2], f[U2 + 1]]).toEqual([128, 50, 77]);
    engine.setBlackout(true);
    f = engine.renderFrame(0);
    expect([f[0], f[U2]]).toEqual([0, 0]);
  });
});

describe('routing', () => {
  const artnet: OutputDriverConfig = { driver: 'artnet', artnetIp: '10.0.0.5', artnetUniverse: 4 };

  it('numbers network universes in order from the start number', () => {
    expect(resolveUniverseRoutes(artnet, {}, [1, 2, 4]).map((r) => r.config?.artnetUniverse)).toEqual([4, 5, 7]);
  });

  it('sends only universe 1 to a USB Pro, unless another has its own output', () => {
    const usb: OutputDriverConfig = { driver: 'enttec-usb', serialPort: '/dev/x' };
    const [one, two, three] = resolveUniverseRoutes(usb, { 3: artnet }, [1, 2, 3]);
    expect(one.config).toEqual(usb);
    expect(two.config).toBeNull();
    expect(two.problem).toBeTruthy();
    expect(three.config).toEqual(artnet);
  });

  it('refuses to send two universes to one destination', () => {
    const [one, two] = resolveUniverseRoutes(artnet, { 2: artnet }, [1, 2]);
    expect(one.config).toBeTruthy();
    expect(two).toMatchObject({ config: null, problem: 'Universe 1 already goes to this output' });
  });

  it('ignores invalid universe numbers', () => {
    const show = makeShow();
    show.fixtures.par.universe = 99;
    expect(usedUniverses(show.fixtures)).toEqual([1]);
  });
});

describe('OutputRouter', () => {
  class Fake extends CaptureOutput {
    closed = 0;
    constructor(readonly cfg: OutputDriverConfig) { super(); }
    close() { this.closed++; }
  }
  function rig(main: OutputDriverConfig, universes: number[]) {
    const made: Fake[] = [];
    const router = new OutputRouter(main, {}, universes, (c): DMXOutput => {
      const f = new Fake(c); made.push(f); return f;
    });
    return { made, router };
  }

  it('gives each driver its own 512 channels', async () => {
    const { made, router } = rig({ driver: 'sacn', sacnUniverse: 1 }, [1, 2]);
    const engine = new DmxEngine(40, router);
    new Patch(engine).init(twoUniverseShow());
    await engine.openOutput();
    router.send(engine.renderFrame(0));
    expect(made.map((m) => m.last.length)).toEqual([512, 512]);
    expect(made.map((m) => m.last[0])).toEqual([255, 100]);
  });

  it('leaves the other universes running when one changes', async () => {
    const { made, router } = rig({ driver: 'sacn', sacnUniverse: 1 }, [1, 2]);
    await router.open();
    await router.setOverride(2, { driver: 'artnet', artnetIp: '10.0.0.5', artnetUniverse: 9 });
    expect(made.map((m) => m.closed)).toEqual([0, 1, 0]);
    await router.setUniverses([1]);
    expect(made.map((m) => m.closed)).toEqual([0, 1, 1]);
    await router.close();
    expect(made.map((m) => m.closed)).toEqual([1, 1, 1]);
  });

  it('keeps working universes open when another fails to open', async () => {
    const good = new CaptureOutput();
    const router = new OutputRouter({ driver: 'sacn', sacnUniverse: 1 }, {}, [1, 2], (c) => {
      if (c.sacnUniverse === 2) return { open: async () => { throw new Error('no'); }, send() {}, close() {} };
      return good;
    });
    await expect(router.open()).rejects.toThrow('no');
    router.send(new Uint8Array(8192));
    expect(good.frames.length).toBe(1);
  });

  describe('when an output stops working', () => {
    /** An adapter that can be unplugged and plugged back in. */
    function adapter(pluggedIn: boolean) {
      const state = { pluggedIn, opened: [] as Fake[], status: [] as boolean[] };
      const router = new OutputRouter({ driver: 'enttec-usb', serialPort: '/dev/x' }, {}, [1], (c) => {
        const f = new Fake(c);
        f.open = async () => { if (!state.pluggedIn) throw new Error('no such file'); state.opened.push(f); };
        return f;
      }, 5);
      router.onStatus = (working) => state.status.push(working);
      return { state, router, unplug: () => { state.pluggedIn = false; state.opened.at(-1)!.onLost!(); } };
    }

    it('connects once an adapter missing at startup appears', async () => {
      const { state, router } = adapter(false);
      await expect(router.open()).rejects.toThrow('no such file');
      expect(router.working).toBe(false);
      state.pluggedIn = true;
      await vi.waitFor(() => expect(router.working).toBe(true));
      router.send(new Uint8Array(8192));
      expect(state.opened.map((f) => f.frames.length)).toEqual([1]);
      expect(state.status).toEqual([false, true]);
      await router.close();
    });

    it('releases a lost adapter and picks it up again', async () => {
      const { state, router, unplug } = adapter(true);
      await router.open();
      unplug();
      await vi.waitFor(() => expect(state.opened[0].closed).toBe(1));
      expect(state.status).toEqual([false]);
      state.pluggedIn = true;
      await vi.waitFor(() => expect(state.opened).toHaveLength(2));
      expect(state.status).toEqual([false, true]);
      await router.close();
    });

    it('stops trying once closed', async () => {
      const { state, router } = adapter(false);
      await router.open().catch(() => {});
      await router.close();
      state.pluggedIn = true;
      await new Promise((r) => setTimeout(r, 30));
      expect(state.opened).toHaveLength(0);
    });
  });
});

describe('Art-Net on the wire', () => {
  it('labels each universe and sends a dark frame before closing', async () => {
    const packets: Buffer[] = [];
    const listener = dgram.createSocket('udp4');
    listener.on('message', (m) => packets.push(m));
    // Any free port: avoids clashing with other Art-Net software on this machine
    await new Promise<void>((r) => listener.bind(0, '127.0.0.1', r));
    const port = listener.address().port;

    const router = new OutputRouter(
      { driver: 'artnet', artnetIp: '127.0.0.1', artnetUniverse: 255 }, {}, [1, 2],
      (c) => new ArtNetOutput(c.artnetIp, c.artnetUniverse, port),
    );
    const engine = new DmxEngine(40, router);
    new Patch(engine).init(twoUniverseShow());
    await engine.openOutput();
    router.send(engine.renderFrame(0));
    await new Promise((r) => setTimeout(r, 25)); // one frame apart, as in the real loop
    await engine.close();
    await new Promise((r) => setTimeout(r, 50));
    listener.close();

    const seen = packets.map((p) => [p.readUInt16LE(14), p[18], p.length]);
    expect(seen).toHaveLength(4);
    expect(seen).toEqual(expect.arrayContaining([[255, 255, 530], [256, 100, 530], [255, 0, 530], [256, 0, 530]]));
  });
});
