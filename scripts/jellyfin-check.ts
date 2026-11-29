// Local check of On Deck's Jellyfin code against a server on your network (the live app needs a public https
// address; this doesn't). Run:  node scripts/jellyfin-check.ts http://192.168.1.20:8096 [tv|movie] [tmdbId] [title]
// It prints a Quick Connect code: enter it in Jellyfin (your profile → Quick Connect). The token stays in memory.
import {
  findByTmdb,
  itemUrl,
  libraryIndex,
  publicInfo,
  quickConnectApproved,
  quickConnectSignIn,
  quickConnectStart,
  signOut,
  watchState,
  type Kind,
} from '../supabase/functions/_shared/jellyfinApi.ts'

const [url, kind = 'tv', tmdb = '1399', title = 'Game of Thrones'] = process.argv.slice(2)
if (!url) {
  console.log('Usage: node scripts/jellyfin-check.ts <server url> [tv|movie] [tmdbId] [title]')
  process.exit(1)
}
const s = { url: url.replace(/\/+$/, ''), deviceId: 'on-deck-local-check' as string, token: undefined as string | undefined }

const info = await publicInfo(s)
console.log(`Server: ${info.serverName} (Jellyfin ${info.version})`)
const qc = await quickConnectStart(s)
console.log(`\nQuick Connect code: ${qc.code}\nEnter it in Jellyfin → your profile → Quick Connect. Waiting…`)
const deadline = Date.now() + 5 * 60_000
while (!(await quickConnectApproved(s, qc.secret))) {
  if (Date.now() > deadline) throw new Error('Timed out')
  await new Promise((r) => setTimeout(r, 2500))
}
const auth = await quickConnectSignIn(s, qc.secret)
s.token = auth.token
console.log(`Signed in as ${auth.username}\n`)

try {
  const index = await libraryIndex(s, auth.userId)
  const movies = [...index.keys()].filter((k) => k.startsWith('movie:')).length
  console.log(`Library: ${movies} movies and ${index.size - movies} shows with TMDB ids`)

  const item = await findByTmdb(s, auth.userId, kind as Kind, title, Number(tmdb))
  if (!item) console.log(`"${title}" (TMDB ${tmdb}) isn't on this server for ${auth.username}.`)
  else {
    console.log(`Found "${item.Name}"\n  ${itemUrl(s, item.Id, auth.serverId || info.serverId)}`)
    console.log('  Watch state:', JSON.stringify(await watchState(s, auth.userId, kind as Kind, item)))
  }
} finally {
  await signOut(s)
  console.log('\nSigned out (the test session is removed from Jellyfin).')
}
