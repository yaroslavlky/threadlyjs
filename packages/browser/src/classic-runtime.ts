import { capabilities } from '@threadlyjs/runtime'
import { serve, type Transport } from '@threadlyjs/scheduler'
import { atomicsRequest } from './atomics.js'
import type { ProxyWindow } from './bridge.js'
import { acceptChannel } from './channel.js'
import type { BrowserWindow } from './dom.js'
import { workerEvents } from './events.js'
import type { ForwardName } from './forward.js'
import { forwardKey, setupKey, taskKey } from './protocol.js'
import { createProxyWindow } from './proxy/worker.js'
import { forwardCall, loadScripts, type ScriptPlan } from './scripts.js'

/**
 * Register one handler in a dedicated browser worker. Only the worker may wait.
 * Each synchronous DOM access times out after 5,000 ms. Completed writes are not rolled back.
 * @experimental
 * @example
 * serveBrowser(({ document }) => document.title)
 */
export function serveBrowser<Input = void, Output = unknown>(
  handler: (window: ProxyWindow & BrowserWindow, input: Input) => Output | PromiseLike<Output>,
): void {
  requireWorker()
  acceptChannel((port) => startSession(port, handler))
}

function requireWorker() {
  if (
    !globalThis.crossOriginIsolated ||
    !capabilities().blocking ||
    typeof document !== 'undefined'
  ) {
    throw new Error('serveBrowser requires a cross-origin isolated worker')
  }
}

export function startSession<Input, Output>(
  port: Transport,
  handler?: (window: ProxyWindow & BrowserWindow, input: Input) => Output | PromiseLike<Output>,
) {
  if (!handler) requireWorker()
  const request = atomicsRequest(port, 5000)
  const events = workerEvents(request)
  let window = createProxyWindow(request, events) as ProxyWindow & BrowserWindow

  serve(events.wrap(port), {
    [setupKey]: async (input) => {
      const plan = input as ScriptPlan
      if (!handler && plan.type !== 'classic') throw new TypeError('Expected a classic session')
      await loadScripts(window, plan)
      if (plan.type === 'classic') window = globalThis as unknown as ProxyWindow & BrowserWindow
    },
    [forwardKey]: async (input) => {
      const { name, args } = input as { name: ForwardName; args: unknown[] }

      await forwardCall(window, name, args)
    },
    [taskKey]: (input) => {
      if (!handler) throw new Error('The built-in classic entry has no run handler')
      return handler(window, input as Input)
    },
  })
}
