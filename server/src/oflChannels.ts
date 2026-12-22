/**
 * oflChannels.ts — moving-light details of Open Fixture Library modes, shared
 * by the live lookup (oflProxy.ts) and the bulk importer (scripts/import-ofl.ts).
 */

interface Cap { type?: string; shutterEffect?: string; dmxRange?: [number, number] }
export interface OflChannelInfo {
  capability?: Cap;
  capabilities?: Cap[];
  fineChannelAliases?: string[];
}

/** 16-bit low bytes: they belong to another channel and never get a name of their own. */
export function fineAliases(available: Record<string, OflChannelInfo>): Set<string> {
  return new Set(Object.values(available).flatMap((ch) => ch.fineChannelAliases ?? []));
}

/**
 * Offsets of the pan and tilt fine channels in a mode.
 * `named` maps an OFL channel key to the lites param it became.
 */
export function panTiltFine(
  channels: Array<string | null>,
  available: Record<string, OflChannelInfo>,
  named: Map<string, string>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, param] of named) {
    if (param !== 'pan' && param !== 'tilt') continue;
    const alias = available[key]?.fineChannelAliases?.[0];
    const at = alias ? channels.indexOf(alias) : -1;
    if (at >= 0) out[`${param}Fine`] = at;
  }
  return out;
}

/** Value that opens the shutter, when 0 would leave it closed. */
export function openShutter(ch: OflChannelInfo): number | undefined {
  const at = (v: number) => (ch.capabilities ?? []).find((c) => c.dmxRange && v >= c.dmxRange[0] && v <= c.dmxRange[1]);
  if (at(0)?.shutterEffect !== 'Closed') return undefined;
  const open = ch.capabilities?.find((c) => c.shutterEffect === 'Open')?.dmxRange;
  return open && open[1] <= 255 ? Math.round((open[0] + open[1]) / 2) : undefined;
}

interface Entry { mode: string; channelCount: number; params: Record<string, number> }

/**
 * Repair a bundled library entry. The bundled file was built by an importer
 * that dropped fine channels: its counts leave them out and only a gap in the
 * offsets shows where they were.
 */
export function repairEntry<E extends Entry>(e: E): E {
  const params = { ...e.params };
  const used = new Set(Object.values(params));
  const last = Math.max(...used);
  const { pan, tilt } = params;
  if (pan !== undefined && tilt !== undefined && params.panFine === undefined && params.tiltFine === undefined) {
    if (tilt > pan + 1 && !used.has(pan + 1)) {
      params.panFine = pan + 1;                                    // pan, fine, tilt, fine
      if (!used.has(tilt + 1)) params.tiltFine = tilt + 1;
    } else if (tilt === pan + 1 && tilt + 2 < last && !used.has(tilt + 1) && !used.has(tilt + 2)) {
      params.panFine = tilt + 1;                                   // pan, tilt, fine, fine
      params.tiltFine = tilt + 2;
    }
  }
  const stated = Number(/(\d+)\s*-?\s*ch/i.exec(e.mode)?.[1] ?? 0); // "16ch"
  return { ...e, params, channelCount: Math.max(e.channelCount, stated <= 512 ? stated : 0, ...Object.values(params).map((o) => o + 1)) };
}
