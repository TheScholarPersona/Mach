/** Client-Seite des Worker-RPC: typsichere Aufrufe der ForgeApi. */
import type { ForgeApi, RpcRequest, RpcResponse } from './worker/protocol.ts';

export function connect(worker: Worker): ForgeApi {
  let next = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  worker.onmessage = (ev: MessageEvent<RpcResponse>) => {
    const p = pending.get(ev.data.id);
    if (!p) return;
    pending.delete(ev.data.id);
    if (ev.data.ok) p.resolve(ev.data.value);
    else p.reject(new Error(ev.data.error));
  };
  worker.onerror = (ev) => {
    for (const p of pending.values()) p.reject(new Error(`Worker-Fehler: ${ev.message || 'unbekannt'}`));
    pending.clear();
  };
  return new Proxy({} as ForgeApi, {
    get: (_t, method: string) =>
      (...args: unknown[]) =>
        new Promise((resolve, reject) => {
          const id = next++;
          pending.set(id, { resolve, reject });
          const transfer = args.filter((a): a is Uint8Array => a instanceof Uint8Array).map((a) => a.buffer as ArrayBuffer);
          const req: RpcRequest = { id, method: method as keyof ForgeApi, args };
          worker.postMessage(req, transfer);
        }),
  });
}
