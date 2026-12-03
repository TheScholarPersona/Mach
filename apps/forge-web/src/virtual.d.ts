declare module 'virtual:forge-sqlite-wasm' {
  export const wasmGzBase64: string;
  export const wasmMeta: { rawSize: number; gzSize: number; sha256: string };
}
