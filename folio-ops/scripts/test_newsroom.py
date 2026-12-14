from runpy import run_path
from pathlib import Path
import unittest, os
from unittest.mock import patch

with patch.dict(os.environ, {"FOLIO_SITE_DOMAIN": "example.com"}):
    decision = run_path(str(Path(__file__).with_name("editorial-feedback.py")))[
        "decision"
    ]


class Feedback(unittest.TestCase):
    def test_traffic(self):
        self.assertIsNone(decision({"seen_a": 199}, False))
        self.assertIsNone(decision({"seen_a": 200, "open_a": 12}, False))
        self.assertEqual(decision({"seen_a": 200, "open_a": 11}, False), "experiment")
        self.assertEqual(
            decision({"chapter_view": 100, "turn1": 3, "prompt2": 14}, False), "prompt2"
        )

    def test_experiment(self):
        m = dict(seen_a=200, open_a=12, seen_b=200, open_b=60)
        self.assertEqual(decision(m, True), "winner")
        self.assertEqual(decision(dict(m, open_b=14), True), "retain")
        self.assertIsNone(decision(dict(m, seen_b=199), True))
        self.assertIsNone(decision(dict(m, open_b=210), True))


if __name__ == "__main__":
    unittest.main()
