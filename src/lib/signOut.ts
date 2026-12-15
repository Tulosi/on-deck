// Signing out, from anywhere it's offered (the account menu, the new-password screen, joining while signed in): the
// session ends and this device's copy of the library goes with it.
import { useQueryClient } from '@tanstack/react-query'
import { data } from './data'
import { clearOfflineCache } from './offlineCache'

export function useSignOut() {
  const queryClient = useQueryClient()
  return async () => {
    await data?.auth.signOut()
    queryClient.clear()
    void clearOfflineCache()
  }
}
