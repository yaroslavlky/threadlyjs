export interface Transport {
  post(message: unknown, transfer?: ArrayBuffer[]): void
  listen(onMessage: (message: unknown) => void, onFailure: (error: Error) => void): () => void
  terminate(): Promise<void>
}
