/** A message endpoint for one worker or its parent. The connection owns termination. */
export interface Transport {
  /** Send a structured-clone message. Successful transfers detach the listed buffers. */
  post(message: unknown, transfer?: ArrayBuffer[]): void
  /** Subscribe to messages and failures. Call the returned function to unsubscribe. */
  listen(onMessage: (message: unknown) => void, onFailure: (error: Error) => void): () => void
  /** Set only if fulfillment of terminate() proves the worker has exited. */
  readonly joinsOnTerminate?: true
  /** Release the endpoint and its listeners. Repeated calls are safe. */
  terminate(): Promise<void>
}
