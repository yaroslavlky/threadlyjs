import { thread } from '@threadlyjs/core'
import { summarize } from '../../../../examples/react/orders'

export const filterOrders = thread((query: string) => summarize(query))
