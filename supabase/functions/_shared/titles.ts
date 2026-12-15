// Saving a title the sources looked up (TMDB, IGDB, Steam, Hardcover): one place for the failure handling.
import { HttpError } from './http.ts'
import { store } from './store.ts'

/** Saves the title and returns the saved row. A failure is logged and answered as `title_save_failed`. */
export async function saveTitle(row: Record<string, unknown>) {
  try {
    return await store().titles.save(row)
  } catch (err) {
    console.error(err)
    throw new HttpError(500, 'title_save_failed')
  }
}
