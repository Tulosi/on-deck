/**
 * Reads every row of a query. The server hands back at most 1000 rows per request and says nothing when it cuts a
 * list short, so a bigger table is read in pages of 1000 until a short page comes back.
 */
export const PAGE = 1000
export async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) return { data: rows, error }
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < PAGE) return { data: rows, error: null }
  }
}
