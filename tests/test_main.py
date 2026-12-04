"""Tests for the retired Modal application."""

from fastapi.testclient import TestClient

from shortmail.app.main import NEW_APP_ORIGIN, app

client = TestClient(app)


def test_dashboard_authenticated_redirects_to_new_app():
    """The legacy dashboard is retired; it permanently redirects to the new app."""
    response = client.get("/dashboard", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP_ORIGIN}/"


def test_dashboard_unauthenticated_redirects_to_new_app():
    """Unauthenticated dashboard visits also leave the Modal app."""
    response = client.get("/dashboard", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP_ORIGIN}/"


def test_legacy_login_redirects_to_new_app():
    """WorkOS login on Modal is retired; visitors go to the new app root."""
    response = client.get("/login", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP_ORIGIN}/"
