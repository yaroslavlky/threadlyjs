import type { CompileOptions } from '@threadlyjs/compiler'

/** Worker extraction settings shared by all bundler adapters. */
export interface PluginOptions {
  /**
   * Enable synchronous page access for trusted browser tasks. Defaults to false.
   * Pass true for a read-only DOM proxy or grant individual permissions in an object.
   * Set mode to 'facade' for a smaller API with static member diagnostics.
   * Requires @threadlyjs/browser and a cross-origin isolated page.
   * @experimental
   */
  dom?: NonNullable<CompileOptions['dom']>
}
