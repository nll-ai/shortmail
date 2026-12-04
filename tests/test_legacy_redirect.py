"""Legacy Modal app must redirect to the Next.js ShortMail app and never send mail."""

from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from shortmail.models.application import User
from shortmail.utils import generate_vanity_name

NEW_APP = "https://shortmail.nonlinearlabs.ai"
ERIC_HASH = "cce87ae9c1d7"
ERIC_VANITY = "ericmjl"


def test_get_send_legacy_hash_redirects_to_new_vanity(client: TestClient):
    """GET /send/<legacy hash> permanently redirects to the new vanity URL."""
    response = client.get(f"/send/{ERIC_HASH}", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP}/send/{ERIC_VANITY}"


def test_post_send_redirects_and_does_not_call_email_sender(
    client: TestClient,
):
    """POST /send/... must 308-redirect and never call the email sender."""
    with patch("shortmail.utils.send_email") as mock_send:
        response = client.post(
            f"/send/{ERIC_HASH}",
            data={
                "sender_name": "Ada Lovelace",
                "sender_email": "ada@example.com",
                "reply_needed": "yes",
                "subject": "Hello",
                "message": "Please send the figure data.",
            },
            follow_redirects=False,
        )

    assert response.status_code == 308
    assert response.headers["location"] == f"{NEW_APP}/send/{ERIC_VANITY}"
    mock_send.assert_not_called()


def test_post_send_empty_body_still_redirects_without_email(client: TestClient):
    """A POST without form fields still redirects; it must not 422 into a send."""
    with patch("shortmail.utils.send_email") as mock_send:
        response = client.post(
            f"/send/{ERIC_HASH}",
            follow_redirects=False,
        )

    assert response.status_code == 308
    assert response.headers["location"] == f"{NEW_APP}/send/{ERIC_VANITY}"
    mock_send.assert_not_called()


def test_get_send_known_vanity_redirects_to_that_vanity(
    client: TestClient, db: Session
):
    """A stored vanity name is preserved on the new-app send URL."""
    db.add(
        User(
            email="alice@example.com",
            vanity_name="alice",
            display_name="Alice",
            is_paid=True,
        )
    )
    db.commit()

    response = client.get("/send/alice", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP}/send/alice"


def test_get_send_generated_hash_maps_to_stored_vanity(
    client: TestClient, db: Session
):
    """The generated email hash still finds a user who later chose a vanity."""
    email = "bob@example.com"
    db.add(
        User(
            email=email,
            vanity_name="bob",
            display_name="Bob",
            is_paid=True,
        )
    )
    db.commit()
    hash_id = generate_vanity_name(email)

    response = client.get(f"/send/{hash_id}", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP}/send/bob"


def test_get_send_unknown_identifier_falls_back_to_homepage(client: TestClient):
    """Unknown send targets fall back to the new app homepage."""
    response = client.get("/send/nobody-here", follow_redirects=False)

    assert response.status_code == 301
    assert response.headers["location"] == f"{NEW_APP}/"


def test_other_legacy_pages_redirect_to_new_app_root(client: TestClient):
    """Dashboard, login, and the home page all permanently redirect to the new root."""
    for path in ("/", "/dashboard", "/login", "/admin"):
        response = client.get(path, follow_redirects=False)
        assert response.status_code == 301, path
        assert response.headers["location"] == f"{NEW_APP}/", path


def test_other_legacy_post_redirects_without_preserving_work(
    client: TestClient,
):
    """Legacy POST pages other than /send permanently redirect and do no work."""
    with patch("shortmail.utils.send_email") as mock_send:
        response = client.post(
            "/add_subject_heading",
            data={"heading": "Hello"},
            follow_redirects=False,
        )

    assert response.status_code == 308
    assert response.headers["location"] == f"{NEW_APP}/"
    mock_send.assert_not_called()
