import { parentPort } from 'node:worker_threads'
const results = new Map([
  ['empty', []],
  ['multiple', [{ copy: 1 }, { copy: 2 }]],
  ['ambiguous', [{ copy: 1, record: {} }]],
  ['invalidInput', [{ input: 0 }]],
  ['invalidMixedInput', [{ input: [0, 0] }]],
  ['invalidEdge', [{ mixed: [0, [{ object: [['field', 1]] }]] }]],
  ['invalidRoot', [{ mixed: [-1, [{ copy: null }]] }]],
])
parentPort.postMessage({ version: 1, type: 'ready', keys: [...results.keys()] })
parentPort.on('message', ({ id, key }) => {
  parentPort.postMessage({ version: 1, type: 'result', id, value: results.get(key) })
})
