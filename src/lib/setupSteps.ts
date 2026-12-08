// The setup guide's words, one entry per outside service, in the guide's order. The fields, key checks and the
// key page come from the server (Admin → Services); this file holds only the instructions. Links and steps were
// checked against the services' pages in Dec 2026; sign-up pages change, so check them each release.

export type SetupServiceId = 'tmdb' | 'igdb' | 'hardcover' | 'mdblist' | 'omdb' | 'itad' | 'ggdeals' | 'steam'

/** A step's sentence, with an optional link that opens the exact page it talks about. */
export interface SetupInstruction {
  text: string
  link?: { href: string; label: string }
}

export interface SetupPicture {
  src: string
  alt: string
  /** When it was taken, shown as "As of …" so an out-of-date picture says so. */
  taken: string
}

export interface SetupStep {
  id: SetupServiceId
  /** The guide's heading for this step. */
  title: string
  /** One sentence on what it does in On Deck. */
  why: string
  minutes: number
  /** Where the account is made, shown as "Needs an account at …". */
  account: string | null
  steps: SetupInstruction[]
  picture?: SetupPicture
  /** What stays off without it, for the Done summary. */
  without: string
}

export const SETUP_STEPS: SetupStep[] = [
  {
    id: 'tmdb',
    title: 'Movies and TV',
    why: 'TMDB supplies movie and TV search, details, posters, cast, trailers and More like this.',
    minutes: 3,
    account: 'themoviedb.org',
    steps: [
      {
        text: 'Create a free account and confirm your email.',
        link: { href: 'https://www.themoviedb.org/signup', label: 'Sign up at TMDB' },
      },
      {
        text: 'Open Settings → API and request a key. Choose Developer, accept the terms and fill in the short form: personal, non-commercial use; any address will do for the website, such as this On Deck’s.',
        link: { href: 'https://www.themoviedb.org/settings/api', label: 'Open TMDB’s API settings' },
      },
      {
        text: 'Copy the API Read Access Token: the long one that starts with eyJ, not the short API Key above it.',
      },
    ],
    without: 'Movies and TV use On Deck’s built-in key.',
  },
  {
    id: 'igdb',
    title: 'Games',
    why: 'IGDB supplies game search, details and covers. It’s run by Twitch, so the key comes from a Twitch account.',
    minutes: 5,
    account: 'twitch.tv',
    steps: [
      {
        text: 'Sign in to Twitch (or make a free account) and turn on two-factor authentication. Twitch’s developer console requires it.',
        link: { href: 'https://www.twitch.tv/settings/security', label: 'Open Twitch’s security settings' },
      },
      {
        text: 'In the developer console, choose Register Your Application.',
        link: { href: 'https://dev.twitch.tv/console/apps', label: 'Open the Twitch developer console' },
      },
      {
        text: 'Fill it in: any name that’s unique on Twitch (for example “On Deck” and your name), OAuth Redirect URL http://localhost (it’s never used), Category Application Integration, Client Type Confidential. Then choose Create.',
      },
      {
        text: 'Open the app with Manage. Copy the Client ID, then choose New Secret and copy the secret. Twitch shows the secret only once.',
      },
    ],
    without: 'Game search is off, and games can’t be added.',
  },
  {
    id: 'hardcover',
    title: 'Books',
    why: 'Hardcover supplies book search, details and covers.',
    minutes: 2,
    account: 'hardcover.app',
    steps: [
      {
        text: 'Create a free account, or sign in.',
        link: { href: 'https://hardcover.app/', label: 'Open Hardcover' },
      },
      {
        text: 'Open Settings → Hardcover API and copy the token.',
        link: { href: 'https://hardcover.app/account/api', label: 'Open Hardcover’s API page' },
      },
    ],
    without: 'Book search is off, and books can’t be added.',
  },
  {
    id: 'mdblist',
    title: 'IMDb and Rotten Tomatoes scores',
    why: 'MDBList supplies the IMDb and Rotten Tomatoes scores on movie and TV pages.',
    minutes: 2,
    account: 'mdblist.com',
    steps: [
      {
        text: 'Sign in to MDBList. It uses another account to sign in, such as Trakt, Google or Discord.',
        link: { href: 'https://mdblist.com/', label: 'Open MDBList' },
      },
      {
        text: 'Open Preferences, find the API section and copy the key. The free plan allows 1,000 lookups a day, plenty for On Deck, which saves scores on each title.',
        link: { href: 'https://mdblist.com/preferences/#api', label: 'Open MDBList’s preferences' },
      },
    ],
    without: 'Movie and TV pages show TMDB’s score only.',
  },
  {
    id: 'omdb',
    title: 'Backup for IMDb scores',
    why: 'OMDb answers for IMDb scores when MDBList can’t. Worth it, but not needed.',
    minutes: 2,
    account: null,
    steps: [
      {
        text: 'Request a free key: choose FREE, and enter your email and name.',
        link: { href: 'https://www.omdbapi.com/apikey.aspx', label: 'Request an OMDb key' },
      },
      {
        text: 'OMDb emails the key with an activation link. Click the link first: the key doesn’t work until you do.',
      },
    ],
    without: 'When MDBList can’t answer, there’s no IMDb score.',
  },
  {
    id: 'itad',
    title: 'Game prices',
    why: 'IsThereAnyDeal supplies game prices from official stores, plus Steam reviews and tags.',
    minutes: 3,
    account: 'isthereanydeal.com',
    steps: [
      {
        text: 'Sign in to IsThereAnyDeal, or make a free account.',
        link: { href: 'https://isthereanydeal.com/', label: 'Open IsThereAnyDeal' },
      },
      {
        text: 'Open your apps and register a new one with any name.',
        link: { href: 'https://isthereanydeal.com/apps/my/', label: 'Open My apps' },
      },
      {
        text: 'Copy the app’s API key. Ignore the OAuth details; On Deck doesn’t use them.',
      },
    ],
    without: 'Game pages show no store prices.',
  },
  {
    id: 'ggdeals',
    title: 'Key-shop prices',
    why: 'gg.deals adds prices from key shops alongside the official stores.',
    minutes: 2,
    account: 'gg.deals',
    steps: [
      {
        text: 'Sign in to gg.deals, or make a free account.',
        link: { href: 'https://gg.deals/', label: 'Open gg.deals' },
      },
      {
        text: 'Open the API page and copy your key from Get your API key. It’s free for personal use.',
        link: { href: 'https://gg.deals/api/', label: 'Open gg.deals’ API page' },
      },
    ],
    without: 'Game pages show official stores only.',
  },
  {
    id: 'steam',
    title: 'Steam',
    why: 'Lets On Deck read Steam profiles: marking games people already own, and importing their Steam library.',
    minutes: 2,
    account: 'steampowered.com',
    steps: [
      {
        text: 'Sign in and register a key: enter any domain name (this On Deck’s address is fine), accept the terms and copy the key. Steam gives keys only to accounts that have spent at least US$5.',
        link: { href: 'https://steamcommunity.com/dev/apikey', label: 'Open Steam’s Web API key page' },
      },
      {
        text: 'Each person still adds their own Steam profile in their Settings; this key only lets On Deck look it up.',
      },
    ],
    without: 'Owned games aren’t marked, and Steam libraries can’t be imported.',
  },
]

export const setupStepById = (id: string | null) => SETUP_STEPS.find((s) => s.id === id)

// Which steps were skipped on purpose, and whether the guide was finished once. Kept on this device: the hosted
// site has one admin, and a skipped step only changes the "Finish setting up" banner.
const KEY = 'ondeck.setup'

export interface SetupProgress {
  skipped: SetupServiceId[]
  finishedAt: string | null
}

export function readSetupProgress(): SetupProgress {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SetupProgress> | null
    return { skipped: Array.isArray(v?.skipped) ? v.skipped : [], finishedAt: v?.finishedAt ?? null }
  } catch {
    return { skipped: [], finishedAt: null }
  }
}

export function writeSetupProgress(p: SetupProgress) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    // Private mode: progress just isn't remembered.
  }
}
