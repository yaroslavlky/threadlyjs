/** FIFO with constant-time removal by identity for aborts and deadlines. */
export class Queue<T> {
  private nodes = new Map<T, Link<T>>()
  private head: Link<T> | undefined
  private tail: Link<T> | undefined

  get length() {
    return this.nodes.size
  }

  get first() {
    return this.head?.value
  }

  push(value: T) {
    const node = { value, prev: this.tail, next: undefined }
    if (this.tail) this.tail.next = node
    else this.head = node
    this.tail = node
    this.nodes.set(value, node)
  }

  delete(value: T) {
    const node = this.nodes.get(value)
    if (!node) return false
    if (node.prev) node.prev.next = node.next
    else this.head = node.next
    if (node.next) node.next.prev = node.prev
    else this.tail = node.prev
    return this.nodes.delete(value)
  }

  [Symbol.iterator]() {
    return this.nodes.keys()
  }
}

type Link<T> = {
  value: T
  prev: Link<T> | undefined
  next: Link<T> | undefined
}
