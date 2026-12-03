import unittest

from erviss_sari_fetch import build_payload, filter_rows


def row(pathogen, pathogentype, subtype, indicator, value):
    return {"survtype": "SARI virological", "countryname": "EU/EEA", "yearweek": "2026-W47", "pathogen": pathogen,
            "pathogentype": pathogentype, "pathogensubtype": subtype, "indicator": indicator, "age": "total", "value": value}


class ErvissSariTests(unittest.TestCase):
    def test_rsv_breakdown_rows_are_not_added_to_the_total(self):
        # ECDC publishes an RSV total row and its breakdown (untyped + RSV-A + RSV-B = total).
        rows = [
            row("RSV", "RSV", "RSV", "detections", "29"),
            row("RSV", "RSV untyped", "NA", "detections", "24"),
            row("RSV", "RSV-A", "NA", "detections", "4"),
            row("RSV", "RSV-B", "NA", "detections", "1"),
            row("RSV", "RSV", "RSV", "tests", "1070"),
            row("RSV", "RSV", "RSV", "positivity", "2.7"),
            row("Influenza", "Influenza", "total", "detections", "102"),
            row("Influenza", "Influenza A", "A(H1)pdm09", "detections", "7"),
            row("Influenza", "Influenza untyped", "Influenza untyped", "detections", "46"),
        ]
        payload = build_payload(filter_rows(rows))
        detections = {entry["virus"]: entry["detections"] for entry in payload["detections"]}
        self.assertEqual(detections["RSV"], 29)
        self.assertEqual(detections["RSV-A"], 4)
        self.assertEqual(detections["RSV untyped"], 24)
        self.assertEqual(detections["Influenza"], 102)
        self.assertEqual(detections["A(H1)pdm09"], 7)
        self.assertEqual(payload["positivity"], [{"dataset": "ERVISS", "region": "EU/EEA", "year": 2026, "week": 47,
                                                  "virus": "RSV", "positivity": 2.7, "tests": 1070}])


if __name__ == "__main__":
    unittest.main()
