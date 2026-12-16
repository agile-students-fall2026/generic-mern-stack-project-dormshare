// Which header to show (#307). While a stored session is still being checked, or its check
// failed, the user's state is unknown, so no signed-out links are shown.
export function navigationState(restoration, currentUser) {
  if (currentUser) return 'signed-in'
  return restoration?.status === 'ready' ? 'signed-out' : 'pending'
}
