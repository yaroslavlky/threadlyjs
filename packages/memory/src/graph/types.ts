declare const graphBrand: unique symbol
declare const rootBrand: unique symbol

/** Identifies the creating realm's graph root, which alone may close the graph. @experimental */
export interface SharedRoot {
  readonly [rootBrand]: true
}

/** Identity shared by the local views of a graph. @experimental */
export interface SharedHandle<T extends object = object> {
  readonly [graphBrand]: T
}

/** Options for a bounded shared graph. @experimental */
export interface SharedOptions {
  /** Maximum body bytes, excluding directory, pins and metadata. Defaults to 1 MiB. */
  capacity?: number
}

/** Limits for acquiring and committing a transaction. @experimental */
export interface TransactionOptions {
  /** Abort before commit. An already committed change cannot be reversed. */
  signal?: AbortSignal
  /** Maximum wait in milliseconds, including time spent editing. Defaults to 5 seconds. */
  timeoutMs?: number
}

type ElementOf<T> = T extends { readonly [index: number]: infer E } ? E : never

type Contents<T extends object> = T extends readonly (infer E)[]
  ? {
      [index: number]: SharedValue<E>
      length: number
      push(...values: (E | SharedValue<E>)[]): number
      at(index: number): SharedValue<E> | undefined
      pop(): SharedValue<E> | undefined
      [Symbol.iterator](): IterableIterator<SharedValue<E>>
    }
  : T extends ReadonlyMap<infer K, infer V>
    ? {
        readonly size: number
        get(key: K | SharedValue<K>): SharedValue<V> | undefined
        set(key: K | SharedValue<K>, value: V | SharedValue<V>): Shared<T>
        has(key: K | SharedValue<K>): boolean
        delete(key: K | SharedValue<K>): boolean
        clear(): void
        [Symbol.iterator](): IterableIterator<[SharedValue<K>, SharedValue<V>]>
      }
    : T extends ReadonlySet<infer E>
      ? {
          readonly size: number
          add(value: E | SharedValue<E>): Shared<T>
          has(value: E | SharedValue<E>): boolean
          delete(value: E | SharedValue<E>): boolean
          clear(): void
          [Symbol.iterator](): IterableIterator<SharedValue<E>>
        }
      : T extends Date
        ? Pick<Date, 'getTime'>
        : T extends RegExp
          ? Pick<RegExp, 'source' | 'flags'>
          : T extends ArrayBufferView
            ? {
                readonly length: number
                readonly byteLength: number
                readonly byteOffset: number
                readonly buffer: Shared<ArrayBuffer>
                [index: number]: ElementOf<T>
                copy(): T
                at(index: number): ElementOf<T> | undefined
                [Symbol.iterator](): IterableIterator<ElementOf<T>>
                set(source: ArrayLike<ElementOf<T>>, offset?: number): void
              }
            : T extends ArrayBuffer
              ? Pick<ArrayBuffer, 'byteLength'> & { copy(): ArrayBuffer }
              : { -readonly [K in keyof T]: SharedValue<T[K]> }

type SharedValue<T> = T extends object ? Shared<T> : T

/** Live data in one shared arena. Use shared.snapshot() for native JS objects. @experimental */
export type Shared<T extends object> = SharedHandle<T> & Contents<T>
