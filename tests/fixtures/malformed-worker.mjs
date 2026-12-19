import { parentPort } from 'node:worker_threads'
const results = new Map([
  ['empty', []],
  ['multiple', [{ copy: 1 }, { copy: 2 }]],
  ['ambiguous', [{ copy: 1, record: {} }]],
  ['invalidInput', [{ input: 0 }]],
])
parentPort.postMessage({ version: 1, type: 'ready', keys: [...results.keys()] })
parentPort.on('message', ({ id, key }) => {
  parentPort.postMessage({ version: 1, type: 'result', id, value: results.get(key) })
})
