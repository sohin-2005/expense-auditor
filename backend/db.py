import json
import logging
import os
import re
import sys
from dataclasses import dataclass
from typing import Any, List, Optional
from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from config import BOOT_ERRORS, DATABASE_URL
from domain.util import FETCH_ALL_MAX_ROWS, POSTGREST_PAGE_SIZE

logger = logging.getLogger(__name__)

# Connection pool for PostgreSQL
_pool: Optional[ConnectionPool[psycopg.Connection[dict[str, Any]]]] = None

def get_pool() -> ConnectionPool[psycopg.Connection[dict[str, Any]]]:
    global _pool
    if _pool is None:
        try:
            _pool = ConnectionPool(
                conninfo=DATABASE_URL,
                min_size=1,
                max_size=15,
                timeout=10.0,
                kwargs={"row_factory": dict_row}
            )
            # Verify connectivity
            with _pool.connection() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
        except Exception as e:
            BOOT_ERRORS.append(f"PostgreSQL connection failed: {e}")
            logger.exception("Failed to initialize PostgreSQL pool")
            raise
    return _pool


def close_pool():
    global _pool
    if _pool is not None:
        try:
            _pool.close()
        except Exception:
            pass
        _pool = None


@dataclass
class QueryResult:
    data: Any
    count: Optional[int] = None


class TableQuery:
    """Fluent query builder providing PostgREST/Supabase compatibility over PostgreSQL."""

    def __init__(self, table_name: str):
        self.table_name = table_name
        self._operation = "select"
        self._select_cols = "*"
        self._payload = None
        self._filters: List[tuple] = []
        self._order_by: List[tuple] = []
        self._limit: Optional[int] = None
        self._offset: Optional[int] = None
        self._on_conflict: Optional[str] = None
        self._is_single = False

    def select(self, cols: str = "*"):
        self._operation = "select"
        self._select_cols = cols
        return self

    def insert(self, payload: Any):
        self._operation = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict):
        self._operation = "update"
        self._payload = payload
        return self

    def delete(self):
        self._operation = "delete"
        return self

    def upsert(self, payload: Any, on_conflict: Optional[str] = None):
        self._operation = "upsert"
        self._payload = payload
        self._on_conflict = on_conflict
        return self

    def eq(self, column: str, value: Any):
        self._filters.append((column, "=", value))
        return self

    def neq(self, column: str, value: Any):
        self._filters.append((column, "!=", value))
        return self

    def is_(self, column: str, value: Any):
        if str(value).lower() in ("null", "none"):
            self._filters.append((column, "IS", None))
        else:
            self._filters.append((column, "IS", value))
        return self

    @property
    def not_(self):
        parent = self

        class _NotProxy:
            def is_(self, column: str, value: Any) -> "TableQuery":
                if str(value).lower() in ("null", "none"):
                    parent._filters.append((column, "IS_NOT", None))
                else:
                    parent._filters.append((column, "IS_NOT", value))
                return parent

            def eq(self, column: str, value: Any) -> "TableQuery":
                parent._filters.append((column, "!=", value))
                return parent

            def in_(self, column: str, values: list) -> "TableQuery":
                parent._filters.append((column, "NOT IN", tuple(values) if values else (None,)))
                return parent

        return _NotProxy()

    def in_(self, column: str, values: list):
        self._filters.append((column, "IN", tuple(values) if values else (None,)))
        return self

    def gte(self, column: str, value: Any):
        self._filters.append((column, ">=", value))
        return self

    def lte(self, column: str, value: Any):
        self._filters.append((column, "<=", value))
        return self

    def ilike(self, column: str, pattern: str):
        self._filters.append((column, "ILIKE", pattern))
        return self

    def order(self, column: str, desc: bool = False):
        self._order_by.append((column, "DESC" if desc else "ASC"))
        return self

    def limit(self, count: int):
        self._limit = count
        return self

    def range(self, start: int, end: int):
        self._offset = start
        self._limit = max(0, end - start + 1)
        return self

    def single(self):
        self._is_single = True
        return self

    def _build_where_clause(self) -> tuple[sql.Composable, list]:
        if not self._filters:
            return sql.SQL(""), []
        conditions: list[sql.Composable] = []
        params: list[Any] = []
        op_map: dict[str, sql.SQL] = {
            "=": sql.SQL(" = %s"),
            "!=": sql.SQL(" != %s"),
            ">": sql.SQL(" > %s"),
            ">=": sql.SQL(" >= %s"),
            "<": sql.SQL(" < %s"),
            "<=": sql.SQL(" <= %s"),
            "LIKE": sql.SQL(" LIKE %s"),
            "ILIKE": sql.SQL(" ILIKE %s"),
        }
        for col, op, val in self._filters:
            clean_col = col.strip().strip('"')
            identifier = sql.Identifier(clean_col)
            if op == "IS":
                if val is None or str(val).lower() in ("null", "none"):
                    conditions.append(sql.Composed([identifier, sql.SQL(" IS NULL")]))
                else:
                    conditions.append(sql.Composed([identifier, sql.SQL(" IS NOT NULL")]))
            elif op == "IS_NOT":
                if val is None or str(val).lower() in ("null", "none"):
                    conditions.append(sql.Composed([identifier, sql.SQL(" IS NOT NULL")]))
                else:
                    conditions.append(sql.Composed([identifier, sql.SQL(" IS NULL")]))
            elif op == "IN":
                conditions.append(sql.Composed([identifier, sql.SQL(" = ANY(%s)")]))
                params.append(list(val))
            elif op == "NOT IN":
                conditions.append(sql.Composed([sql.SQL("NOT ("), identifier, sql.SQL(" = ANY(%s))")]))
                params.append(list(val))
            else:
                op_sql = op_map.get(op, sql.SQL(" = %s"))
                conditions.append(sql.Composed([identifier, op_sql]))
                params.append(val)
        where_sql = sql.Composed([sql.SQL(" WHERE "), sql.SQL(" AND ").join(conditions)])
        return where_sql, params

    def execute(self) -> QueryResult:
        pool = get_pool()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                where_sql, params = self._build_where_clause()
                table_ident = sql.Identifier(self.table_name)

                if self._operation == "select":
                    # Parse selected columns
                    if self._select_cols == "*":
                        cols_sql = sql.SQL("*")
                    else:
                        parts = [p.strip() for p in self._select_cols.split(",") if p.strip()]
                        cols_sql = sql.SQL(", ").join(
                            sql.Identifier(p.strip('"')) for p in parts
                        )
                    query = sql.SQL("SELECT {cols} FROM {table}{where}").format(
                        cols=cols_sql,
                        table=table_ident,
                        where=where_sql
                    )

                    if self._order_by:
                        order_parts: list[sql.Composable] = []
                        for col, direction in self._order_by:
                            clean_col = col.strip().strip('"')
                            dir_sql = sql.SQL("ASC") if direction.upper() == "ASC" else sql.SQL("DESC")
                            order_parts.append(sql.Composed([
                                sql.Identifier(clean_col),
                                sql.SQL(" "),
                                dir_sql
                            ]))
                        query = sql.Composed([query, sql.SQL(" ORDER BY "), sql.SQL(", ").join(order_parts)])

                    if self._limit is not None:
                        query = sql.Composed([query, sql.SQL(" LIMIT %s")])
                        params.append(self._limit)
                    if self._offset is not None:
                        query = sql.Composed([query, sql.SQL(" OFFSET %s")])
                        params.append(self._offset)

                    cur.execute(query, params)
                    rows = cur.fetchall()
                    data = rows[0] if (self._is_single and rows) else (None if self._is_single else rows)
                    return QueryResult(data=data, count=len(rows))

                elif self._operation == "insert":
                    if not self._payload:
                        return QueryResult(data=[])
                    payloads: list[dict[str, Any]] = self._payload if isinstance(self._payload, list) else [self._payload]
                    if not payloads:
                        return QueryResult(data=[])
                    all_keys = list(payloads[0].keys())
                    keys_ident = sql.SQL(", ").join(sql.Identifier(k.strip('"')) for k in all_keys)
                    placeholders = sql.SQL(", ").join(sql.SQL("%s") for _ in all_keys)

                    query = sql.SQL("INSERT INTO {table} ({keys}) VALUES ({vals}) RETURNING *").format(
                        table=table_ident,
                        keys=keys_ident,
                        vals=placeholders
                    )
                    inserted: list[dict[str, Any]] = []
                    for row in payloads:
                        row_vals = []
                        for k in all_keys:
                            v = row.get(k)
                            if isinstance(v, (dict, list)):
                                v = json.dumps(v)
                            row_vals.append(v)
                        cur.execute(query, row_vals)
                        res = cur.fetchone()
                        if res and isinstance(res, dict):
                            inserted.append(res)
                    conn.commit()
                    data = inserted[0] if (self._is_single and inserted) else inserted
                    return QueryResult(data=data, count=len(inserted))

                elif self._operation == "update":
                    if not self._payload or not isinstance(self._payload, dict):
                        return QueryResult(data=[])
                    set_parts: list[sql.Composable] = []
                    update_params: list[Any] = []
                    for k, v in self._payload.items():
                        clean_k = k.strip().strip('"')
                        set_parts.append(sql.Composed([sql.Identifier(clean_k), sql.SQL(" = %s")]))
                        if isinstance(v, (dict, list)):
                            v = json.dumps(v)
                        update_params.append(v)
                    query = sql.SQL("UPDATE {table} SET {set_clause}{where} RETURNING *").format(
                        table=table_ident,
                        set_clause=sql.SQL(", ").join(set_parts),
                        where=where_sql
                    )
                    cur.execute(query, update_params + params)
                    rows = cur.fetchall()
                    conn.commit()
                    return QueryResult(data=rows)

                elif self._operation == "delete":
                    query = sql.SQL("DELETE FROM {table}{where} RETURNING *").format(
                        table=table_ident,
                        where=where_sql
                    )
                    cur.execute(query, params)
                    rows = cur.fetchall()
                    conn.commit()
                    return QueryResult(data=rows)

                elif self._operation == "upsert":
                    if not self._payload:
                        return QueryResult(data=[])
                    payloads: list[dict[str, Any]] = self._payload if isinstance(self._payload, list) else [self._payload]
                    if not payloads:
                        return QueryResult(data=[])
                    keys = list(payloads[0].keys())
                    keys_ident = sql.SQL(", ").join(sql.Identifier(k.strip('"')) for k in keys)
                    placeholders = sql.SQL(", ").join(sql.SQL("%s") for _ in keys)

                    # Determine conflict target
                    conflict_col = self._on_conflict or keys[0]
                    update_keys = [k for k in keys if k != conflict_col]
                    if update_keys:
                        update_clause = sql.Composed([
                            sql.SQL(" DO UPDATE SET "),
                            sql.SQL(", ").join(
                                sql.Composed([sql.Identifier(k), sql.SQL(" = EXCLUDED."), sql.Identifier(k)]) for k in update_keys
                            )
                        ])
                    else:
                        update_clause = sql.SQL(" DO NOTHING")

                    query = sql.SQL(
                        "INSERT INTO {table} ({keys}) VALUES ({vals}) "
                        "ON CONFLICT ({conflict_target}){update_clause} RETURNING *"
                    ).format(
                        table=table_ident,
                        keys=keys_ident,
                        vals=placeholders,
                        conflict_target=sql.Identifier(conflict_col),
                        update_clause=update_clause
                    )
                    upserted: list[dict[str, Any]] = []
                    for row in payloads:
                        row_vals = []
                        for k in keys:
                            v = row.get(k)
                            if isinstance(v, (dict, list)):
                                v = json.dumps(v)
                            row_vals.append(v)
                        cur.execute(query, row_vals)
                        res = cur.fetchone()
                        if res and isinstance(res, dict):
                            upserted.append(res)
                    conn.commit()
                    data = upserted[0] if (self._is_single and upserted) else upserted
                    return QueryResult(data=data, count=len(upserted))

                raise HTTPException(500, f"Unknown operation: {self._operation}")


class PostgresClient:
    """Client interface mirroring Supabase client for seamless drop-in replacement."""

    def table(self, table_name: str) -> TableQuery:
        return TableQuery(table_name)

    def from_(self, table_name: str) -> TableQuery:
        return TableQuery(table_name)

    def rpc(self, func_name: str, params: Optional[dict] = None) -> Any:
        class RpcCaller:
            def __init__(self, f_name: str, p: Optional[dict]):
                self.func_name = f_name
                self.params = p or {}

            def execute(self) -> QueryResult:
                pool = get_pool()
                with pool.connection() as conn:
                    with conn.cursor() as cur:
                        if self.func_name == "analytics_summary":
                            cur.execute(
                                sql.SQL("SELECT public.analytics_summary(%s, %s) AS result"),
                                (self.params.get("p_company_id"), self.params.get("p_employee_id"))
                            )
                            row = cur.fetchone()
                            data = row["result"] if (row and isinstance(row, dict)) else {}
                            return QueryResult(data=data)

                        elif self.func_name == "match_policy_chunks":
                            q_emb = self.params.get("p_query_embedding")
                            emb_param = str(q_emb) if q_emb is not None else None
                            cur.execute(
                                sql.SQL("SELECT * FROM public.match_policy_chunks(%s, %s, %s::vector, %s, %s, %s)"),
                                (
                                    self.params.get("p_company_id"),
                                    self.params.get("p_version"),
                                    emb_param,
                                    self.params.get("p_query_text"),
                                    self.params.get("p_match_count", 8),
                                    self.params.get("p_candidates", 24),
                                )
                            )
                            rows = cur.fetchall()
                            return QueryResult(data=rows)
                        else:
                            # Generic function call
                            arg_keys = list(self.params.keys())
                            placeholders = sql.SQL(", ").join(sql.SQL("%s") for _ in arg_keys)
                            args = [self.params[k] for k in arg_keys]
                            query = sql.SQL("SELECT * FROM public.{func}({args})").format(
                                func=sql.Identifier(self.func_name),
                                args=placeholders
                            )
                            cur.execute(query, args)
                            rows = cur.fetchall()
                            return QueryResult(data=rows)
        return RpcCaller(func_name, params)


_client = PostgresClient()

def db() -> PostgresClient:
    return _client

def require_supabase() -> PostgresClient:
    """Kept for backward compatibility across routers/deps."""
    return _client

# ───────────────── ENVIRONMENT & RUNTIME TUNING ─────────────────

FAST_MODE = os.getenv("EXPENSE_AUDIT_FAST_MODE", "1").strip().lower() in {"1", "true", "yes", "on"}

OCR_MAX_TOKENS = 1800
AUDIT_MAX_TOKENS = 1500
TRIP_MAX_TOKENS = 2500

POLICY_CONTEXT_MAX_CHARS = 12000 if FAST_MODE else 18000
RECEIPT_PDF_MAX_PAGES = 8 if FAST_MODE else 20
RECEIPT_PDF_TEXT_MAX_CHARS = 7000 if FAST_MODE else 12000

POLICY_RETRIEVAL_MODE = (os.getenv("POLICY_RETRIEVAL_MODE") or "shadow").strip().lower()
if POLICY_RETRIEVAL_MODE not in {"keyword", "vector", "shadow"}:
    BOOT_ERRORS.append(
        f"POLICY_RETRIEVAL_MODE={POLICY_RETRIEVAL_MODE!r} is not one of keyword, vector, shadow. Falling back to keyword."
    )
    POLICY_RETRIEVAL_MODE = "keyword"

POLICY_CACHE_TTL_SECONDS = 300
BASE_CURRENCY = (os.getenv("BASE_CURRENCY") or "USD").strip().upper() or "USD"
FX_CACHE_TTL_SECONDS = 900


async def offload(fn, *args, **kwargs):
    """Run a blocking call off the event loop."""
    return await run_in_threadpool(fn, *args, **kwargs)


def insert_row(table: str, payload: dict, what: str):
    """Insert one row into table, failing loudly on error."""
    try:
        return db().table(table).insert(payload).execute()
    except HTTPException:
        raise
    except Exception as e:
        m = re.search(r"Could not find the '([^']+)' column", str(e))
        if m:
            logger.error("%s insert failed: table %r has no column %r.", what, table, m.group(1))
            raise HTTPException(
                status_code=500,
                detail=f"{what} could not be saved: database is missing '{m.group(1)}' column. Apply 001_init.sql migration.",
            )
        logger.exception("%s insert failed", what)
        raise


def fetch_all_rows(build_query, page_size: int = POSTGREST_PAGE_SIZE, max_rows: int = FETCH_ALL_MAX_ROWS):
    """Read every row of a query, paging through up to max_rows."""
    rows = []
    offset = 0
    while offset < max_rows:
        res = build_query().range(offset, offset + page_size - 1).execute()
        batch = res.data or []
        rows.extend(batch)
        if len(batch) < page_size:
            return rows
        offset += page_size

    logger.warning("fetch_all_rows stopped at %d rows; result truncated", max_rows)
    return rows


def verify_password(email: str, password: str) -> bool:
    """Verify password against users table with bcrypt."""
    import bcrypt

    email = str(email or "").strip().lower()
    if not (email and password):
        return False

    try:
        pool = get_pool()
        with pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql.SQL("SELECT password_hash FROM public.users WHERE email = %s"), (email,))
                user: Any = cur.fetchone()
                if not user or not isinstance(user, dict) or not user.get("password_hash"):
                    return False
                stored_hash = str(user["password_hash"]).encode("utf-8")
                return bcrypt.checkpw(password.encode("utf-8"), stored_hash)
    except Exception:
        logger.exception("password verification failed for %s", email)
        return False
