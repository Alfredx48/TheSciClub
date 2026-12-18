/** One `column.op.value` condition of a PostgREST or() filter, as a test. */
function condition(text: string): (row: Record<string, unknown>) => boolean {
  const group = /^(and|or)\((.*)\)$/.exec(text);
  if (group) {
    const parts = splitTop(group[2] ?? '').map(condition);
    return group[1] === 'and'
      ? (row) => parts.every((test) => test(row))
      : (row) => parts.some((test) => test(row));
  }
  const listed = /^([a-z_]+)\.in\.\((.*)\)$/.exec(text);
  if (listed) {
    const [, column = '', values = ''] = listed;
    const wanted = new Set(values.split(','));
    return (row) => wanted.has(String(row[column]));
  }
  const match = /^([a-z_]+)\.(eq|gt|gte|lt|lte)\.(.*)$/.exec(text);
  if (!match) throw new Error(`unexpected filter ${text}`);
  const [, column = '', op, raw = ''] = match;
  const value = raw.replace(/^"(.*)"$/, '$1');
  return (row) => {
    const cell = row[column];
    if (typeof cell !== 'string' && typeof cell !== 'number') return false;
    const compared = String(cell).localeCompare(value);
    if (op === 'eq') return compared === 0;
    if (op === 'gt') return compared > 0;
    if (op === 'gte') return compared >= 0;
    if (op === 'lt') return compared < 0;
    return compared <= 0;
  };
}

/** Commas outside parentheses and quotes. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '(') depth += 1;
    else if (!quoted && c === ')') depth -= 1;
    else if (!quoted && depth === 0 && c === ',') {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** A REST boundary with the same default row cap as the local API.
 * Tests keep the real hooks and force them to request subsequent pages.
 */
export function pagedDatabase(tables: Record<string, Record<string, unknown>[]>) {
  const requests: { table: string; first: number; last: number }[] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const order: { column: string; ascending: boolean }[] = [];
    let first = 0;
    let last = 999;
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      gte: (column: string, value: string) => {
        rows = rows.filter((row) => String(row[column]) >= value);
        return query;
      },
      lte: (column: string, value: string) => {
        rows = rows.filter((row) => String(row[column]) <= value);
        return query;
      },
      or: (filter: string) => {
        const test = condition(`or(${filter})`);
        rows = rows.filter(test);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        rows = rows.filter((row) => values.includes(row[column]));
        return query;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        order.push({ column, ascending: options?.ascending ?? true });
        return query;
      },
      range: (start: number, end: number) => {
        first = start;
        last = end;
        return query;
      },
      abortSignal: () => query,
      overrideTypes: () => query,
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally thenable.
      then: (resolve: (result: { data: Record<string, unknown>[]; error: null }) => unknown) => {
        requests.push({ table, first, last });
        rows.sort((a, b) => {
          for (const { column, ascending } of order) {
            const comparison = String(a[column]).localeCompare(String(b[column]));
            if (comparison) return ascending ? comparison : -comparison;
          }
          return 0;
        });
        return Promise.resolve(
          resolve({ data: rows.slice(first, Math.min(last + 1, first + 1000)), error: null }),
        );
      },
    };
    return query;
  };
  return { from, requests };
}
