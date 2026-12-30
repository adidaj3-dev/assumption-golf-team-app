"""Runs the real API code against a small in-memory stand-in for Supabase, so
the tests need no project, keys or network."""
import json
import os
import random
import sys
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from supabase import ClientOptions, create_client

# Set before importing main, and always overriding a real backend/.env.
os.environ["SUPABASE_URL"] = "http://supabase.test"
os.environ["SUPABASE_SERVICE_KEY"] = "test.test.test"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main  # noqa: E402

MAX_ROWS = 1000  # Supabase's default "Max rows" setting
MAX_URL_LENGTH = 8000  # proxies in front of a database commonly reject URLs around this long


class FakeSupabase:
    """Answers the requests the Supabase client sends. Like the real one,
    it never returns more than MAX_ROWS rows, promises no particular order
    unless asked for one, and rejects very long URLs. Joined tables are not
    computed: store the nested value on the row, e.g. {"holes": {"par": 4}}.
    The one exception is a round's player, looked up from the players table."""

    def __init__(self):
        self.tables = {}

    def add(self, table, *rows):
        self.tables.setdefault(table, []).extend(rows)

    def handle(self, request: httpx.Request) -> httpx.Response:
        if len(str(request.url)) > MAX_URL_LENGTH:
            return httpx.Response(414, json={"message": "URI too long", "code": "414", "hint": None, "details": None})

        name = request.url.path.rsplit("/", 1)[-1]
        if request.method == "POST":
            return httpx.Response(201, json=self._insert(name, request))
        rows = list(self.tables.get(name, []))
        random.shuffle(rows)
        order, offset, limit = "", 0, MAX_ROWS
        for key, value in request.url.params.multi_items():
            if key in ("select", "columns"):
                continue
            elif key == "order":
                order = value
            elif key == "offset":
                offset = int(value)
            elif key == "limit":
                limit = min(int(value), MAX_ROWS)
            else:
                rows = [r for r in rows if self._matches(r.get(key), value)]
        if request.method == "PATCH":
            for row in rows:
                row.update(json.loads(request.content))
            return httpx.Response(200, json=rows)
        if request.method == "DELETE":
            self.tables[name] = [r for r in self.tables.get(name, []) if not any(r is gone for gone in rows)]
            return httpx.Response(200, json=rows)
        assert request.method == "GET"
        if "players!player_id(" in request.url.params.get("select", ""):
            people = {p["id"]: p for p in self.tables.get("players", [])}
            rows = [r if "players" in r else {**r, "players": people[r["player_id"]]} for r in rows]

        for part in reversed(order.split(",") if order else []):
            column, direction = part.split(".")[:2]
            rows.sort(key=lambda r: r[column], reverse=direction == "desc")
        rows = rows[offset:offset + limit]

        if "vnd.pgrst.object" in request.headers.get("accept", ""):
            assert len(rows) == 1, "single() needs exactly one row"
            return httpx.Response(200, json=rows[0])
        return httpx.Response(200, json=rows)

    def _insert(self, name, request):
        """Inserts rows; an upsert updates the ones already there."""
        sent = json.loads(request.content)
        is_upsert = "merge-duplicates" in request.headers.get("prefer", "")
        keys = request.url.params.get("on_conflict", "id" if is_upsert else "").split(",")
        table, result = self.tables.setdefault(name, []), []
        for new in sent if isinstance(sent, list) else [sent]:
            row = next((r for r in table if keys != [""] and all(r.get(k) == new.get(k) for k in keys)), None)
            if row is None:
                row = {"id": str(uuid4())}
                table.append(row)
            row.update(new)
            result.append(row)
        return result

    @staticmethod
    def _matches(actual, condition):
        operator, _, wanted = condition.partition(".")
        if operator == "not":
            return not FakeSupabase._matches(actual, wanted)
        if operator == "is" and wanted == "null":
            return actual is None
        if isinstance(actual, bool):
            actual = str(actual).lower()
        if operator == "eq":
            return str(actual) == wanted
        if operator == "neq":
            return str(actual) != wanted
        if operator in ("gte", "gt", "lt", "lte"):  # ISO timestamps in one time zone sort as text
            if actual is None:
                return False
            if isinstance(actual, (int, float)):
                wanted = float(wanted)
            return {"gte": actual >= wanted, "gt": actual > wanted, "lt": actual < wanted, "lte": actual <= wanted}[operator]
        if operator == "in":
            return str(actual) in [v.strip('"') for v in wanted.strip("()").split(",")]
        if condition.startswith("ilike.%"):
            return condition[7:-1].lower() in str(actual or "").lower()
        raise NotImplementedError(f"fake database doesn't know the filter {condition!r}")


@pytest.fixture
def db(monkeypatch):
    fake = FakeSupabase()
    http = httpx.Client(transport=httpx.MockTransport(fake.handle))
    monkeypatch.setattr(
        main, "supabase",
        create_client("http://supabase.test", "test.test.test", ClientOptions(httpx_client=http)),
    )
    return fake


@pytest.fixture
def api(db):
    """The API, signed in as the coach."""
    main.app.dependency_overrides[main.get_current_player] = lambda: {"id": "coach", "role": "coach", "team": None}
    yield TestClient(main.app)
    main.app.dependency_overrides.clear()
