"""Configuration for the tests."""

import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ.setdefault("WORKOS_API_KEY", "sk_test_not_a_real_key")
os.environ.setdefault("WORKOS_CLIENT_ID", "client_test_not_a_real_id")
os.environ.setdefault("SECRET_KEY", "test-session-secret")

from shortmail.app.main import app
from shortmail.models.application import Base, get_db

# Use an in-memory SQLite database for testing with thread-local connections
SQLALCHEMY_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


@pytest.fixture(scope="function")
def db():
    """Create a test database."""
    # Create all tables in the test database
    Base.metadata.create_all(bind=engine)

    # Create a new session for the test
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()

    # Drop all tables after the test
    Base.metadata.drop_all(bind=engine)


@pytest.fixture(scope="function")
def client(db):
    """Create a test client for the application."""

    def override_get_db():
        """Override the get_db function to use the test database."""
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    del app.dependency_overrides[get_db]
