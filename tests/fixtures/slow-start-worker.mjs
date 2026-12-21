import { setTimeout as delay } from 'node:timers/promises'
import { serve } from '@threadlyjs/scheduler'
import { parentTransport } from '@threadlyjs/runtime'

await delay(60)
serve(parentTransport(), { echo: (value) => value })
