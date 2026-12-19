export async function applyAction(state: { total: number }, action: number) {
  if (action === 1) await new Promise((resolve) => setTimeout(resolve, 40))
  state.total += action
  if (action < 0) throw new Error('Invalid action')
  return state
}
