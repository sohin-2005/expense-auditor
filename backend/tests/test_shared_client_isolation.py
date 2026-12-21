"""Password verification and auth isolation tests."""
import inspect
import bcrypt
import pytest

import db
import routers.profile as profile_routes
import routers.auth as auth_routes


def test_password_verification_uses_bcrypt():
    """verify_password must use bcrypt against the database."""
    source = inspect.getsource(db.verify_password)
    assert "bcrypt.checkpw" in source


def test_no_router_imports_supabase_auth():
    """Auth is self-hosted via bcrypt and JWTs; routers must not use external auth clients."""
    for module in (profile_routes, auth_routes):
        source = inspect.getsource(module)
        assert "supabase" not in source.lower() or "supabase" not in source


def test_verify_password_refuses_on_blank_input():
    assert db.verify_password("", "pw") is False
    assert db.verify_password("a@b.c", "") is False


def test_verify_password_handles_db_exception(monkeypatch):
    """A database error must cleanly return False rather than escape as a 500."""
    def _boom():
        raise RuntimeError("database unreachable")

    monkeypatch.setattr(db, "get_pool", _boom)
    assert db.verify_password("a@b.c", "pw") is False
