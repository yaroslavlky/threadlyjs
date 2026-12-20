import process from 'node:process'
import { register } from '@threadlyjs/core'
import { tasks } from './tasks.mjs'

register({
  echo: (value) => value,
  cpu: tasks.cpu,
  crash: () => process.exit(1),
})
