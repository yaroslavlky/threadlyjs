import { isEventOperation, type EventOperation } from './events.js'
import { isProxyOperation, type ProxyOperation, type ProxyResult } from './proxy/protocol.js'

export const setupKey = 'threadly.browser.setup@1'
export const forwardKey = 'threadly.browser.forward@1'
export const taskKey = 'threadly.browser.run@1'
export const requestType = 'threadly.browser.dom@1'
export const replyCapacity = 64 * 1024

export type Operation = EventOperation | ProxyOperation
export type Value = ProxyResult
export type SyncRequest = (operation: Operation) => Value

export function isOperation(input: unknown): input is Operation {
  if (!input || typeof input !== 'object') return false

  return isProxyOperation(input) || isEventOperation(input)
}
