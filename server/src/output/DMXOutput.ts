/** Common interface for all DMX output drivers */
export interface DMXOutput {
  open(): Promise<void>;
  /** Send one 512-byte universe to the physical output */
  send(universe: Uint8Array): void;
  /** Send a final dark frame and release the output. Resolves once released. */
  close(): void | Promise<void>;
  /** Set by the router. Call it if the output stops working after opening, e.g. a cable is pulled. */
  onLost?: () => void;
}
