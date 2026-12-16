"""Offline regression checks for public assets, protected reads, and valid inputs."""
import sys
from pathlib import Path as _Path
sys.path.insert(0, str(_Path(__file__).resolve().parent.parent))
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from backend import app as api


class APIContract(unittest.TestCase):
    def setUp(self):
        self.client = api.app.test_client()
        self.cursor = Mock()
        self.cursor.fetchall.return_value = []

    @contextmanager
    def mock_db(self, **_kwargs):
        yield self.cursor

    def test_only_explicit_public_files_are_served(self):
        with TemporaryDirectory() as directory, patch.object(api, "parent_dir", directory):
            (Path(directory) / "index.html").write_text("<h1>Bible Quiz</h1>")
            (Path(directory) / "internal-notes.txt").write_text("A synthetic non-public file.")
            (Path(directory) / "style.css").write_text("body { margin: 0; }")
            with self.client.get("/") as response:
                self.assertEqual(response.status_code, 200)
            with self.client.get("/style.css") as response:
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(self.client.get("/internal-notes.txt").status_code, 404)

    def test_review_inboxes_require_admin_header(self):
        with patch.dict(api.os.environ, {"ADMIN_KEY": "qa-admin-token"}), patch.object(api, "db_cursor") as db:
            for path in ("/admin/questions", "/admin/reports", "/admin/feedback"):
                with self.subTest(path=path):
                    self.assertEqual(self.client.get(path).status_code, 401)
            db.assert_not_called()
        with patch.dict(api.os.environ, {"ADMIN_KEY": "qa-admin-token"}), patch.object(api, "db_cursor", self.mock_db):
            for path in ("/admin/questions", "/admin/reports", "/admin/feedback"):
                with self.subTest(path=path):
                    response = self.client.get(path, headers={"Admin-Key": "qa-admin-token"})
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.headers["Cache-Control"], "no-store")
                    self.assertEqual(response.json, [])

    def test_question_validation_before_database_access(self):
        good = {"question": "Example?", "options": list("ABCD"), "correct": 1, "difficulty": "normal"}
        bad = [
            [], dict(good, options=["A", "B"]), dict(good, options=["A", "a", "B", "C"]),
            dict(good, correct=True), dict(good, correct=4), dict(good, question=123),
            dict(good, difficulty="unknown")
        ]
        with patch.object(api, "db_cursor") as db:
            for payload in bad:
                with self.subTest(payload=payload):
                    self.assertEqual(self.client.post("/add-question", json=payload).status_code, 400)
            db.assert_not_called()
        with patch.object(api, "db_cursor", self.mock_db):
            self.assertEqual(self.client.post("/add-question", json=good).status_code, 201)
            values = self.cursor.execute.call_args.args[1]
            self.assertEqual(values[1:6], ("A", "B", "C", "D", 1))
            self.assertEqual(values[-2:], ("NORMAL", "PENDING"))

    def test_report_and_feedback_validation(self):
        with patch.object(api, "db_cursor") as db:
            self.assertEqual(self.client.post("/feedback", json={"message": []}).status_code, 400)
            self.assertEqual(self.client.post("/report-question", json={"reason": "Typo", "id": "bad"}).status_code, 400)
            self.assertEqual(self.client.post("/feedback", json={"message": "x" * 35000}).status_code, 413)
            db.assert_not_called()

    def test_loopback_cors_explicitly_supported(self):
        with patch.object(api, "db_cursor", self.mock_db):
            local = self.client.get("/questions/live", headers={"Origin": "http://localhost:8000"})
            other = self.client.get("/questions/live", headers={"Origin": "https://quiz-preview.invalid"})
            self.assertEqual(local.headers.get("Access-Control-Allow-Origin"), "http://localhost:8000")
            self.assertNotIn("Access-Control-Allow-Origin", other.headers)


if __name__ == "__main__":
    unittest.main()
