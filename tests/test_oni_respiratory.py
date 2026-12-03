import json
import tempfile
import unittest
from pathlib import Path

from oni_respiratory import INDEX_URL, article_observations, update_reports


def article(year, week, body):
    return f'<div class="article-details"><h1>Integrált jelentés – {year}. {week}. hét</h1>{body}</div>'


def table(*rows):
    return "<table>" + "".join("<tr>" + "".join(f"<td>{cell}</td>" for cell in row) + "</tr>" for row in rows) + "</table>"


ILI_HEADER = ("Hét", "Influenzaszerű megbetegedés tüneteivel orvoshoz fordulók becsült országos száma",
              "Influenzaszerű megbetegedés tüneteivel orvoshoz fordulók országos aránya 100.000 főre")
INFLUENZA_HEADER = ("Hetek", "Sentinel háziorvosok által beküldött mintaszám", "Igazolt influenza A(H3)", "Igazolt influenza B")


class OniRespiratoryTests(unittest.TestCase):
    def test_published_weeks_and_distinct_surveillance_groups(self):
        page = article(2026, 47, "".join((
            table(ILI_HEADER, ("2026. 47. hét", "22&nbsp;000 fő", "230,9")),
            table(INFLUENZA_HEADER, ("2026. 46. hét", "176", "2", "0"), ("2026. 42. hét", "179", "12", "1")),
            table(("Hetek", "Sentinel háziorvosok által küldött minták száma", "Ebből SARS‑CoV‑2 pozitív", "pozitivitási arány %"),
                  ("2026. 47. hét", "179", "29", "16,2")),
            table(("SARI miatt felvett betegek száma", "Ebből igazolt influenza fertőzött"), ("92", "8")),
        )))
        observations = article_observations(page, (2026, 47))
        current = observations[2026, 47]
        self.assertEqual(current["ili"], {"cases": 22000, "rate_per_100k": 230.9})
        self.assertEqual(current["lab:SARS-CoV-2"], {"tests": 179, "detections": {"SARS-CoV-2": 29}, "positivity": 16.2})
        self.assertEqual(current["sari_detections"], {"Influenza": 8})
        # ONI labelled the W47 influenza row "42. hét"; its 179 samples match the W47 SARS-CoV-2 table.
        self.assertEqual(current["lab:Influenza"], {"tests": 179, "detections": {"Influenza A(H3)": 12, "Influenza B": 1}, "positivity": 7.3})
        self.assertNotIn((2026, 42), observations)
        self.assertEqual(observations[2026, 46]["lab:Influenza"]["positivity"], 1.1)

    def test_mislabelled_last_row_without_matching_samples_is_dropped(self):
        page = article(2026, 47, "".join((
            table(INFLUENZA_HEADER, ("2026. 46. hét", "176", "2", "0"), ("2026. 42. hét", "150", "12", "1")),
            table(("Hetek", "Sentinel háziorvosok által küldött minták száma", "Ebből SARS‑CoV‑2 pozitív", "pozitivitási arány %"),
                  ("2026. 47. hét", "179", "29", "16,2")),
        )))
        observations = article_observations(page, (2026, 47))
        self.assertNotIn("lab:Influenza", observations[2026, 47])
        self.assertNotIn((2026, 42), observations)

    def test_sample_count_is_not_a_week_and_missing_subtype_is_not_zero(self):
        page = article(2026, 50, table(INFLUENZA_HEADER[1:], ("51", "1", "-")))
        lab = article_observations(page, (2026, 50))[2026, 50]["lab:Influenza"]
        self.assertEqual(lab, {"tests": 51, "detections": {"Influenza A(H3)": 1}, "positivity": None})

    def test_interseasonal_prose_keeps_rates_and_explicit_zeroes(self):
        page = article(2026, 21, """
            <p>Az akut légúti fertőzés tüneteivel orvoshoz fordulók aránya 100.000 főre 1 577,9 százezrelék,
            míg az influenzaszerű megbetegedés tüneteivel orvoshoz fordulók országos aránya 100.000 főre 84,4 százezrelék.</p>
            <p>A sentinel orvosok által beküldött 68 minta közül 3 betegnél az RS vírust,
            a hagyományos diagnosztikus célú vizsgálat keretében beérkezett 21 légúti minta közül 2 betegnél szintén RS vírust mutattak ki.
            Az NNGYK-ba beérkezett légúti mintákban sem influenzavírust, sem SARS-CoV-2-t nem mutattak ki.</p>
            <p>71 főt vettek fel kórházba súlyos, akut légúti fertőzés (SARI) miatt, közülük 7 fő részesült intenzív ellátásban.</p>
        """)
        current = article_observations(page, (2026, 21))[2026, 21]
        self.assertEqual(current["ari"], {"rate_per_100k": 1577.9})
        self.assertEqual(current["ili"], {"rate_per_100k": 84.4})
        self.assertEqual(current["sari"], {"admissions": 71, "icu": 7})
        self.assertEqual(current["lab:RSV"]["detections"], {"RSV": 3})
        self.assertEqual(current["lab:SARS-CoV-2"]["positivity"], 0)
        self.assertEqual(current["lab:Influenza"]["positivity"], 0)

    def test_refresh_prefers_own_report_and_leaves_snapshot_on_latest_failure(self):
        first = INDEX_URL.removesuffix(".html") + "/integralt-2026-52-het.html"
        second = INDEX_URL.removesuffix(".html") + "/integralt-2027-01-het.html"
        pages = {
            INDEX_URL: f'<a href="{second}">Latest</a><a href="{first}">Earlier</a>',
            first: article(2026, 52, table(ILI_HEADER, ("2026. 52. hét", "17 000", "178,3"))),
            second: article(2027, 1, table(ILI_HEADER, ("2026. 52. hét", "20 000", "209,6"), ("2027. 1. hét", "22 000", "230,9"))),
        }
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "snapshot.json"
            self.assertEqual(update_reports(output, fetch=pages.__getitem__), 0)
            before = output.read_text()
            rows = json.loads(before)
            self.assertEqual([(r["year"], r["week"], r["season_year"]) for r in rows], [(2026, 52, 2026), (2027, 1, 2026)])
            self.assertEqual(rows[0]["payload"]["weekly"][0]["cases"], 17000)
            self.assertEqual(rows[0]["payload"]["metadata"]["sources"]["ili"], first)
            self.assertEqual(update_reports(output, fetch=pages.__getitem__), 0)
            self.assertEqual(output.read_text(), before)
            pages[second] = "<body>Temporarily unavailable</body>"
            with self.assertRaisesRegex(ValueError, "latest ONI report"):
                update_reports(output, fetch=pages.__getitem__)
            self.assertEqual(output.read_text(), before)


if __name__ == "__main__":
    unittest.main()
