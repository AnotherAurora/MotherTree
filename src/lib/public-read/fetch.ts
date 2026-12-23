import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import {
  PUBLIC_BULK_MAX_ROWS,
  PUBLIC_FETCH_PAGE_SIZE,
  PUBLIC_ROW_LIMIT,
  PUBLIC_TABLE_COLUMNS,
  isPublicColumn,
  isPublicReadTable,
  publicSelectClause,
  type PublicColumn,
  type PublicReadTable,
  type PublicRow,
} from "@/lib/public-read/allowlist";
import {
  PUBLIC_READ_CACHE_TTL_MS,
  getPublicReadCacheEntry,
  publicReadCacheKey,
  publicReadCacheKeyAll,
  setPublicReadCacheEntry,
} from "@/lib/public-read/cache";
import { createAnonClient } from "@/lib/supabase/anon";
import { paginateQuery } from "@/lib/supabase/paginate-query";

export { PUBLIC_READ_CACHE_TTL_MS };

export type PublicReadResult<T extends PublicReadTable> =
  | { success: true; data: PublicRow<T>[]; truncated: boolean }
  | { success: false; error: string };

export type PublicReadOptions = {
  /** Cap rows returned (hard max: PUBLIC_ROW_LIMIT). */
  limit?: number;
  /** Optional client (defaults to anon). Used by smoke tests. */
  client?: SupabaseClient<Database>;
};

export type PublicReadAllOptions = {
  /** Optional client (defaults to anon). Used by smoke tests. */
  client?: SupabaseClient<Database>;
};

export type PublicReadFilterValue = string | number | boolean | null;

export type PublicReadFilter =
  | {
      column: string;
      operator: "eq";
      value: PublicReadFilterValue;
    }
  | {
      column: string;
      operator: "in";
      value: readonly (string | number | boolean)[];
    };

export type PublicReadQueryOptions<
  T extends PublicReadTable,
  K extends PublicColumn<T> = PublicColumn<T>,
> = {
  /** Explicit projection subset of the table's public allowlist. */
  columns?: readonly K[];
  /** Allowlisted column filters applied before paging. */
  filters?: readonly PublicReadFilter[];
  /** Allowlisted column to order by (default: id). */
  orderBy?: PublicColumn<T>;
  /** Rows per Supabase page (capped at PUBLIC_FETCH_PAGE_SIZE). */
  pageSize?: number;
  /** Safety cap for rows returned (hard max: PUBLIC_BULK_MAX_ROWS). */
  maxRows?: number;
  /** Default true: reuse/write the in-process 5-minute TTL cache. */
  cache?: boolean;
  /** Optional client (defaults to anon). Used by smoke tests. */
  client?: SupabaseClient<Database>;
};

export type PublicProjectedReadResult<
  T extends PublicReadTable,
  K extends PublicColumn<T>,
> =
  | { success: true; data: Pick<PublicRow<T>, K>[]; truncated: boolean }
  | { success: false; error: string };

type LooseFilterBuilder = {
  select(columns: string): LooseFilterBuilder;
  eq(column: string, value: unknown): LooseFilterBuilder;
  in(column: string, values: readonly unknown[]): LooseFilterBuilder;
  is(column: string, value: unknown): LooseFilterBuilder;
  order(column: string): LooseFilterBuilder;
  range(
    from: number,
    to: number,
  ): PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>;
};

function validateQueryFilters<T extends PublicReadTable>(
  table: T,
  filters: readonly PublicReadFilter[] | undefined,
): PublicReadFilter[] | { error: string } {
  const validated: PublicReadFilter[] = [];
  for (const filter of filters ?? []) {
    if (!filter || typeof filter !== "object") {
      return { error: "Invalid filter" };
    }
    if (!isPublicColumn(table, filter.column)) {
      return {
        error: `Column "${filter.column}" is not publicly readable on ${table}`,
      };
    }
    if (filter.operator === "eq") {
      const value = filter.value;
      if (
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        return { error: `Invalid filter value for ${filter.column}` };
      }
    } else if (filter.operator === "in") {
      if (!Array.isArray(filter.value)) {
        return { error: `Filter "${filter.column}" expects an array` };
      }
      for (const value of filter.value) {
        if (
          typeof value !== "string" &&
          typeof value !== "number" &&
          typeof value !== "boolean"
        ) {
          return { error: `Invalid filter value for ${filter.column}` };
        }
      }
    } else {
      return { error: "Unsupported filter operator" };
    }
    validated.push(filter);
  }
  return validated;
}

function publicReadQueryCacheKey(
  table: string,
  columns: readonly string[],
  filters: readonly PublicReadFilter[],
  orderBy: string,
  pageSize: number,
  maxRows: number,
): string {
  return `query:${JSON.stringify({
    table,
    columns,
    filters,
    orderBy,
    pageSize,
    maxRows,
  })}`;
}

/**
 * Allowlisted paginated SELECT with explicit projection and filters. Projects
 * only allowlisted columns, applies RLS via the anon client, and can opt out of
 * the in-process cache (`cache: false`) for fresh per-selection reads.
 */
export async function fetchPublicTableQuery<T extends PublicReadTable>(
  table: T,
  options?: PublicReadQueryOptions<T, PublicColumn<T>> & { columns?: undefined },
): Promise<PublicReadResult<T>>;
export async function fetchPublicTableQuery<
  T extends PublicReadTable,
  K extends PublicColumn<T>,
>(
  table: T,
  options: PublicReadQueryOptions<T, K> & { columns: readonly K[] },
): Promise<PublicProjectedReadResult<T, K>>;
export async function fetchPublicTableQuery<
  T extends PublicReadTable,
  K extends PublicColumn<T> = PublicColumn<T>,
>(
  table: T,
  options: PublicReadQueryOptions<T, K> = {},
): Promise<
  | { success: true; data: unknown[]; truncated: boolean }
  | { success: false; error: string }
> {
  if (!isPublicReadTable(table)) {
    return { success: false, error: `Table "${table}" is not publicly readable` };
  }

  const columns: readonly string[] =
    options.columns ?? PUBLIC_TABLE_COLUMNS[table];
  if (!Array.isArray(columns) || columns.length === 0) {
    return { success: false, error: "columns must be a non-empty array" };
  }
  for (const column of columns) {
    if (!isPublicColumn(table, column)) {
      return {
        success: false,
        error: `Column "${column}" is not publicly readable on ${table}`,
      };
    }
  }

  const filtersResult = validateQueryFilters(table, options.filters);
  if ("error" in filtersResult) {
    return { success: false, error: filtersResult.error };
  }
  const filters = filtersResult;

  const orderBy = options.orderBy ?? "id";
  if (!isPublicColumn(table, orderBy)) {
    return {
      success: false,
      error: `Column "${orderBy}" is not publicly readable on ${table}`,
    };
  }

  const requestedPageSize = options.pageSize ?? PUBLIC_FETCH_PAGE_SIZE;
  if (!Number.isFinite(requestedPageSize) || requestedPageSize < 1) {
    return { success: false, error: "pageSize must be a positive number" };
  }
  const pageSize = Math.min(Math.floor(requestedPageSize), PUBLIC_FETCH_PAGE_SIZE);

  const requestedMaxRows = options.maxRows ?? PUBLIC_BULK_MAX_ROWS;
  if (!Number.isFinite(requestedMaxRows) || requestedMaxRows < 1) {
    return { success: false, error: "maxRows must be a positive number" };
  }
  const maxRows = Math.min(Math.floor(requestedMaxRows), PUBLIC_BULK_MAX_ROWS);

  if (
    filters.some(
      (filter) => filter.operator === "in" && filter.value.length === 0,
    )
  ) {
    return { success: true, data: [], truncated: false };
  }

  const useCache = options.cache !== false;
  const key = publicReadQueryCacheKey(
    table,
    columns,
    filters,
    orderBy,
    pageSize,
    maxRows,
  );
  if (useCache) {
    const cached = getPublicReadCacheEntry(key);
    if (cached) {
      return {
        success: true,
        data: cached.data,
        truncated: cached.truncated,
      };
    }
  }

  const supabase = options.client ?? createAnonClient();
  const base = supabase.from(table) as unknown as LooseFilterBuilder;
  const select = columns.join(",");

  const paged = await paginateQuery<unknown>(
    async (from, to) => {
      let query = base.select(select);
      for (const filter of filters) {
        if (filter.operator === "eq") {
          query =
            filter.value === null
              ? query.is(filter.column, null)
              : query.eq(filter.column, filter.value);
        } else {
          query = query.in(filter.column, filter.value);
        }
      }
      const { data, error } = await query.order(orderBy).range(from, to);
      return { data: data ?? [], error };
    },
    { pageSize, maxRows },
  );

  if (paged.error) {
    return { success: false, error: paged.error };
  }

  const result = {
    success: true as const,
    data: paged.data,
    truncated: paged.truncated,
  };

  if (useCache) {
    setPublicReadCacheEntry(key, {
      data: result.data,
      truncated: result.truncated,
    });
  }

  return result;
}

/**
 * Allowlisted SELECT via anon + RLS. Projects non-timestamp columns only.
 * Soft-deleted rows are excluded by RLS (`deleted_at IS NULL`).
 * Successful reads are cached in-process for 5 minutes (`PUBLIC_READ_CACHE_TTL_MS`).
 */
export async function fetchPublicTable<T extends PublicReadTable>(
  table: T,
  options: PublicReadOptions = {},
): Promise<PublicReadResult<T>> {
  if (!isPublicReadTable(table)) {
    return { success: false, error: `Table "${table}" is not publicly readable` };
  }

  const requested = options.limit ?? PUBLIC_ROW_LIMIT;
  if (!Number.isFinite(requested) || requested < 1) {
    return { success: false, error: "limit must be a positive number" };
  }
  const limit = Math.min(Math.floor(requested), PUBLIC_ROW_LIMIT);
  const key = publicReadCacheKey(table, limit);

  const cached = getPublicReadCacheEntry(key);
  if (cached) {
    return {
      success: true,
      data: cached.data as PublicRow<T>[],
      truncated: cached.truncated,
    };
  }

  const supabase = options.client ?? createAnonClient();
  const select = publicSelectClause(table);

  // Fetch one extra row to detect truncation without a separate count query.
  const { data, error } = await supabase
    .from(table)
    .select(select)
    .limit(limit + 1);

  if (error) {
    return { success: false, error: error.message };
  }

  const rows = (data ?? []) as unknown as PublicRow<T>[];
  const truncated = rows.length > limit;
  const result = {
    success: true as const,
    data: truncated ? rows.slice(0, limit) : rows,
    truncated,
  };

  setPublicReadCacheEntry(key, {
    data: result.data,
    truncated: result.truncated,
  });

  return result;
}

/**
 * Paginated fetch-all for Search catalog loads. Stays within PostgREST page size
 * per request; `truncated` means the safety cap (`PUBLIC_BULK_MAX_ROWS`) was hit.
 */
export async function fetchAllPublicTable<T extends PublicReadTable>(
  table: T,
  options: PublicReadAllOptions = {},
): Promise<PublicReadResult<T>> {
  if (!isPublicReadTable(table)) {
    return { success: false, error: `Table "${table}" is not publicly readable` };
  }

  const key = publicReadCacheKeyAll(table);
  const cached = getPublicReadCacheEntry(key);
  if (cached) {
    return {
      success: true,
      data: cached.data as PublicRow<T>[],
      truncated: cached.truncated,
    };
  }

  const supabase = options.client ?? createAnonClient();
  const select = publicSelectClause(table);

  const paged = await paginateQuery<PublicRow<T>>(
    async (from, to) => {
      const { data, error } = await supabase
        .from(table)
        .select(select)
        .order("id")
        .range(from, to);
      return {
        data: (data ?? []) as unknown as PublicRow<T>[],
        error,
      };
    },
    {
      pageSize: PUBLIC_FETCH_PAGE_SIZE,
      maxRows: PUBLIC_BULK_MAX_ROWS,
    },
  );

  if (paged.error) {
    return { success: false, error: paged.error };
  }

  const result = {
    success: true as const,
    data: paged.data,
    truncated: paged.truncated,
  };

  setPublicReadCacheEntry(key, {
    data: result.data,
    truncated: result.truncated,
  });

  return result;
}
