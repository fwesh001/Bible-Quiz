"""Run Phase 3 category API tests without a real database."""
import sys
from pathlib import Path as _Path
sys.path.insert(0, str(_Path(__file__).resolve().parent.parent))
from contextlib import contextmanager
import unittest
from unittest.mock import Mock, patch

from backend import app as api


class CategoryAPI(unittest.TestCase):
    def setUp(self):
        self.client = api.app.test_client()
        self.cursor = Mock()

    @contextmanager
    def mock_db(self, **_kwargs):
        yield self.cursor

    def test_new_question_uses_canonical_labels(self):
        for category, expected in [
            (" Old  Testament ", "Hebrew-Aramaic Scriptures"),
            ("Christian Greek Scriptures", "Christian Greek Scriptures"),
            ("All", "ALL"),
            (None, "ALL"),
        ]:
            with self.subTest(category=category), patch.object(api, "db_cursor", self.mock_db):
                response = self.client.post("/add-question", json={"question": "Example?", "category": category, "options": list("ABCD"), "correct": 1})
                self.assertEqual(response.status_code, 201)
                self.assertEqual(self.cursor.execute.call_args.args[1][6], expected)

    def test_invalid_categories_are_rejected_before_database_access(self):
        with patch.object(api, "require_admin", return_value=True), patch.object(api, "db_cursor") as db:
            for endpoint in ("/add-question", "/admin/edit/1"):
                for category in ("Not a scripture category", 123):
                    with self.subTest(endpoint=endpoint, category=category):
                        response = self.client.post(endpoint, json={"question": "Example?", "category": category})
                        self.assertEqual(response.status_code, 400)
            db.assert_not_called()

    def test_admin_edit_writes_canonical_category(self):
        with patch.object(api, "require_admin", return_value=True), patch.object(api, "db_cursor", self.mock_db):
            response = self.client.post("/admin/edit/1", json={"question": "Example?", "option_a": "A", "option_b": "B", "option_c": "C", "option_d": "D", "correct_index": 2, "category": " NEW testament "})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(self.cursor.execute.call_args.args[1][6], "Christian Greek Scriptures")

    def test_legacy_approved_rows_are_normalized_on_read(self):
        self.cursor.fetchall.return_value = [
            {"id": 1, "category": "OLD TESTAMENT"},
            {"id": 2, "category": "  New Testament "},
            {"id": 3, "category": None},
        ]
        with patch.object(api, "db_cursor", self.mock_db):
            response = self.client.get("/questions/live")
            self.assertEqual(response.status_code, 200)
            self.assertEqual([row["category"] for row in response.json],
                             ["Hebrew-Aramaic Scriptures", "Christian Greek Scriptures", "ALL"])


if __name__ == "__main__":
    unittest.main()
