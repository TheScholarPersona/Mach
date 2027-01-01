/**
 * Übertragung von RPC-Nachrichten über HTTP (ADR-0113). Der Worker nutzt structured clone; über das Netz braucht es ein
 * eigenes Format, das dieselben Werte erhält: BigInt, `undefined`, nicht endliche Zahlen und Binärdaten (ohne Base64-Aufschlag).
 *
 * Aufbau: 4 Byte Länge des JSON-Teils (big endian) · JSON (UTF-8) · Binärteile hintereinander.
 * Besondere Werte stehen im JSON als `{"$": art, v: …}`; Objekte mit eigenem Schlüssel `$` werden eingepackt.
 */
type Tagged = { $: 'b'; v: [number, number] } | { $: 'i' | 'n'; v: string } | { $: 'u' } | { $: 'o'; v: unknown };

const MAX_DEPTH = 200;

export function encodeMessage(value: unknown): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH) throw new Error('Nachricht ist zu tief verschachtelt');
    switch (typeof v) {
      case 'undefined':
        return { $: 'u' } satisfies Tagged;
      case 'bigint':
        return { $: 'i', v: v.toString() } satisfies Tagged;
      case 'number':
        // JSON kennt weder NaN/Infinity noch -0
        return Number.isFinite(v) && !Object.is(v, -0) ? v : ({ $: 'n', v: Object.is(v, -0) ? '-0' : String(v) } satisfies Tagged);
      case 'function':
      case 'symbol':
        throw new Error('Nachricht enthält einen nicht übertragbaren Wert');
      case 'object':
        break;
      default:
        return v;
    }
    if (v === null) return null;
    if (v instanceof Uint8Array) {
      const ref: Tagged = { $: 'b', v: [offset, v.byteLength] };
      parts.push(v);
      offset += v.byteLength;
      return ref;
    }
    if (Array.isArray(v)) return Array.from(v, (x) => walk(x, depth + 1));
    const proto = Object.getPrototypeOf(v) as unknown;
    if (proto !== Object.prototype && proto !== null) throw new Error(`Nachricht enthält einen nicht übertragbaren Wert (${(v as object).constructor?.name ?? 'Objekt'})`);
    const entries = Object.entries(v).map(([k, x]) => [k, walk(x, depth + 1)] as const);
    const plain = Object.fromEntries(entries);
    return Object.hasOwn(v, '$') ? ({ $: 'o', v: plain } satisfies Tagged) : plain;
  };
  const json = new TextEncoder().encode(JSON.stringify(walk(value, 0)));
  const out = new Uint8Array(4 + json.byteLength + offset);
  new DataView(out.buffer).setUint32(0, json.byteLength);
  out.set(json, 4);
  let at = 4 + json.byteLength;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

export function decodeMessage(bytes: Uint8Array): unknown {
  if (bytes.byteLength < 4) throw new Error('Nachricht ist unvollständig');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const start = 4 + length;
  if (start > bytes.byteLength) throw new Error('Nachricht ist unvollständig');
  const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(4, start))) as unknown;
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH * 2) throw new Error('Nachricht ist zu tief verschachtelt');
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (!Object.hasOwn(v, '$')) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, depth + 1)]));
    const t = v as { $: unknown; v?: unknown };
    switch (t.$) {
      case 'u':
        return undefined;
      case 'i':
        if (typeof t.v !== 'string' || !/^-?\d{1,1000}$/.test(t.v)) break;
        return BigInt(t.v);
      case 'n':
        if (t.v !== '-0' && t.v !== 'NaN' && t.v !== 'Infinity' && t.v !== '-Infinity') break;
        return Number(t.v);
      case 'o':
        if (t.v === null || typeof t.v !== 'object' || Array.isArray(t.v)) break;
        return Object.fromEntries(Object.entries(t.v).map(([k, x]) => [k, walk(x, depth + 1)]));
      case 'b': {
        const [at, size] = Array.isArray(t.v) ? (t.v as unknown[]) : [];
        if (!Number.isSafeInteger(at) || !Number.isSafeInteger(size)) break;
        const from = start + (at as number);
        const to = from + (size as number);
        if ((at as number) < 0 || (size as number) < 0 || to > bytes.byteLength) break;
        return bytes.slice(from, to); // eigene Kopie: Empfänger dürfen den Puffer behalten oder übertragen
      }
    }
    throw new Error('Nachricht enthält einen unbekannten Wert');
  };
  return walk(json, 0);
}
