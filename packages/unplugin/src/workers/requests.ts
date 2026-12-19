import { extname } from 'node:path'

export const clean = (id: string) => id.replace(/[?#].*$/, '')
export const workerId = (filename: string) => `${filename}.threadly-worker${extname(filename)}`
export const urlQuery = '?threadly-url'
export const nativeQuery = '?threadly&worker'
