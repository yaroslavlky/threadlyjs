import { serve } from '../../packages/scheduler/dist/index.mjs'
import { parentTransport } from '../../packages/runtime/dist/browser.mjs'
import { tasks } from '../runtime/tasks.mjs'

serve(parentTransport(), tasks)
