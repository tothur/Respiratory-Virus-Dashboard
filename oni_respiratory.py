"""Import national clinical surveillance observations from ONI's integrated reports."""
from __future__ import annotations

import json
import re
import stat
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen

from lxml import html

from nngyk_extract import _parse_hu_number

INDEX_URL = "https://nngyk.gov.hu/hu/integralt-felugyeleti-rendszer-eredmenyei.html"
ARTICLE_PATH = "/hu/integralt-felugyeleti-rendszer-eredmenyei/"
ARTICLE_WEEK = re.compile(r"-(20\d{2})-(\d{1,2})-het\.html$")
WEEK_LABEL = re.compile(r"(?:(20\d{2})\s*[.\-/]\s*)?(\d{1,2})\s*\.?\s*(het\b.*)?$")
NUMBER = r"\d+(?:[ .]\d{3})*(?:,\d+)?"
ILI = "ILI (flu-like illness)"
ARI = "ARI (acute respiratory infection)"
AGE_GROUPS = ("age0to14", "age15to34", "age35to59", "age60plus")
RECENT_REPORTS = 8

Week = tuple[int, int]


def clean(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = text.translate(str.maketrans({"\u200b": "", "–": "-", "—": "-", "‐": "-", "−": "-"}))
    return " ".join(text.split())


def key(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", clean(text).lower()) if not unicodedata.combining(c))


def quantity(text: str) -> int | float | None:
    match = re.fullmatch(rf"({NUMBER})(?:\s*(?:fo|%o*|‰|szazezrelek))?", key(text))
    if not match:
        return None
    value = match[1].replace(" ", "").replace(".", "")
    return float(value.replace(",", ".")) if "," in value else int(value)


def week_date(week: Week) -> date:
    return date.fromisocalendar(*week, 1)


def next_week(week: Week) -> Week:
    following = (week_date(week) + timedelta(days=7)).isocalendar()
    return following.year, following.week


def year_week(year: int, week: int) -> Week | None:
    try:
        week_date((year, week))
    except ValueError:
        return None
    return year, week


def table_week(label: str, report: Week) -> Week | None:
    match = WEEK_LABEL.fullmatch(key(label))
    if not match or not (match[1] or match[3]):
        return None
    week = int(match[2])
    if match[1]:
        return year_week(int(match[1]), week)
    year, report_week = report
    return year_week(year - (report_week <= 5 and week >= 48), week)


def read_page(url: str) -> str:
    request = Request(url, headers={"User-Agent": "Respiratory-Virus-Dashboard/1.0"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=20) as response:
                return response.read().decode(response.headers.get_content_charset() or "utf-8")
        except OSError as error:
            if attempt == 2 or (isinstance(error, HTTPError) and error.code < 500 and error.code != 429):
                raise
            time.sleep(attempt + 1)
    raise RuntimeError("Unreachable retry state")


def discover_reports(index: str) -> dict[Week, str]:
    reports = {}
    for link in html.fromstring(index).xpath("//a/@href"):
        url = urlsplit(urljoin(INDEX_URL, link))
        match = ARTICLE_WEEK.search(url.path)
        if url.scheme != "https" or url.netloc != "nngyk.gov.hu" or not url.path.startswith(ARTICLE_PATH) or not match:
            continue
        week = year_week(int(match[1]), int(match[2]))
        if week:
            reports.setdefault(week, url._replace(query="", fragment="").geturl())
    if not reports:
        raise ValueError("The ONI index contains no weekly report links")
    return dict(sorted(reports.items()))


def table_rows(table) -> list[list[str]]:
    return [
        [clean(cell.text_content()) for cell in row.xpath("./th|./td")]
        for row in table.xpath("./tr|./thead/tr|./tbody/tr")
        if row.xpath("./th|./td")
    ]


def table_values(row: list[str], columns: dict[int, str]) -> dict:
    return {
        name: value for index, name in columns.items()
        if index < len(row) and (value := quantity(row[index])) is not None
    }


def numbered_rows(header: list[str], rows: list[list[str]], report: Week, *, implicit: bool = False):
    explicit = table_week(header[0], report)
    for row in rows:
        if not row:
            continue
        week = table_week(row[0], report)
        if week is None and (len(rows) == 1 and implicit or key(row[0]).startswith("sentinel haziorvosok")):
            week = explicit or report
        if week and week <= report:
            yield week, row


def consultation_columns(header: list[str]) -> tuple[str | None, dict]:
    for index, label in enumerate(header):
        if "orvoshoz fordul" not in label:
            continue
        if "influenzaszeru" in label:
            syndrome = "ili"
        elif "leguti fertozes" in label:
            syndrome = "ari"
        else:
            continue
        columns = {}
        for column, heading in enumerate(header[index:], index):
            if "100.000" in heading or "100 000" in heading or "szazezrelek" in heading:
                columns[column] = "rate_per_100k"
            elif "orszagos szam" in heading:
                columns[column] = "cases"
        return syndrome, columns
    return None, {}


def influenza_type(label: str) -> str | None:
    if "influenza" not in label:
        return None
    if "h1" in label:
        return "Influenza A(H1N1pdm09)"
    if "h3" in label:
        return "Influenza A(H3)"
    if "(nt)" in label:
        return "Influenza A(NT)"
    if re.search(r"influenza\s+b\b", label):
        return "Influenza B"
    return None


def sentinel_columns(header: list[str]) -> tuple[str | None, dict]:
    if not any("mintaszam" in label or "minta" in label and "sentinel" in label for label in header):
        return None, {}
    columns = {}
    pathogen = None
    for index, label in enumerate(header):
        if "pozitivitasi" in label:
            columns[index] = "positivity"
        elif "mintaszam" in label or "minta" in label and "sentinel" in label:
            columns[index] = "tests"
        elif (subtype := influenza_type(label)) is not None:
            pathogen = "Influenza"
            columns[index] = subtype
        elif "pozitiv" in label:
            names = [name for token, name in (("sars", "SARS-CoV-2"), ("rsv", "RSV"), ("influenza", "Influenza")) if token in label]
            if len(names) == 1:
                pathogen = names[0]
                columns[index] = pathogen
    return pathogen, columns


def lab_result(values: dict, *, complete: bool = True) -> dict:
    tests = values.get("tests")
    detections = {virus: value for virus, value in values.items() if virus not in {"tests", "positivity"}}
    if any(not isinstance(value, int) or tests is not None and value > tests for value in detections.values()):
        return {}
    positives = sum(detections.values())
    if tests is not None and positives > tests:
        return {}
    positivity = values.get("positivity")
    if positivity is None and tests and detections and complete:
        positivity = round(100 * positives / tests, 1)
    if positivity is not None and (tests == 0 or not 0 <= positivity <= 100):
        positivity = None
    return {"tests": tests, "detections": detections, "positivity": positivity} if detections or positivity is not None else {}


def age_table(rows: list[list[str]], header: list[str]) -> dict:
    by_age = {}
    for row in rows:
        if not row:
            continue
        match = re.match(r"(0|15|35|60)\b", row[0])
        if match:
            by_age[match[1]] = row
    if len(by_age) != 4:
        return {}
    result = {}
    for index, label in enumerate(header):
        if "%" in label or "korcsoportos megoszlas" in label:
            field = "ili_age_split"
        elif "szazezer" in label:
            field = "ili_age_rates_per_100k"
        else:
            continue
        values = {age: quantity(by_age[start][index]) for start, age in zip(("0", "15", "35", "60"), AGE_GROUPS)
                  if len(by_age[start]) > index}
        if len(values) == 4 and all(value is not None for value in values.values()):
            if field != "ili_age_split" or 98 <= sum(values.values()) <= 102:
                result[field] = values
    return result


SENTINEL_PROSE = re.compile(
    r"sentinel (?:hazi)?orvosok altal bekuldott (\d+) (?:betegtol szarmazo )?minta (?:kozul|vizsgalata (?:soran|alapjan)) (.+)"
)
VIRUS_TOKENS = (
    (r"influenza\s*a\s*\(?h1(?:n1)?pdm09\)?", "Influenza A(H1N1pdm09)"),
    (r"influenza\s*a\s*\(?h3\)?", "Influenza A(H3)"),
    (r"influenza\s*a\s*\(?nt\)?", "Influenza A(NT)"),
    (r"influenza\s*b\b", "Influenza B"),
    (r"influenza\s*a\b", "Influenza A"),
    (r"influenza(?:\s*virus)?t?\b", "Influenza"),
    (r"sars\s*-?\s*cov\s*-?\s*2", "SARS-CoV-2"),
    (r"rs\s*v(?:irus)?", "RSV"),
    (r"(?:hmpv|(?:human )?metapneumovirus)", "HMPV"),
)
VIRUS = "|".join(pattern for pattern, _ in VIRUS_TOKENS)


def prose_labs(paragraphs: list[str]) -> dict:
    labs = {}
    for paragraph in paragraphs:
        match = SENTINEL_PROSE.search(paragraph)
        if not match:
            continue
        tests, segment = int(match[1]), match[2]
        segment = re.split(r"(?:a (?:hagyomanyos|sentinel korhazak|leguti figyelo)|emellett a kijelolt)", segment)[0]
        segment = re.sub(r"\([^)]*tablazat[^)]*\)", "", segment)
        detections = {}
        for hit in re.finditer(rf"\b(\d+|[a-z]+) (?:betegnel (?:az? )?|volt )({VIRUS})", segment):
            virus = next(label for pattern, label in VIRUS_TOKENS if re.fullmatch(pattern, hit[2]))
            number = int(hit[1]) if hit[1].isdigit() else _parse_hu_number(hit[1])
            if number is not None:
                detections[virus] = number
        negative = re.split(r"mutattak ki|szerepet igazoltak|pozitiv(?: volt)?\.", segment)
        for clause in negative:
            if "nem " not in clause and "sem " not in clause:
                continue
            for pattern, virus in VIRUS_TOKENS[5:]:
                if re.search(pattern, clause) and virus not in detections:
                    detections[virus] = 0
        all_samples_negative = re.search(r"beerkezett leguti mintakban (sem .+?) nem mutattak ki", paragraph)
        if all_samples_negative:
            for pattern, virus in VIRUS_TOKENS[5:]:
                if re.search(pattern, all_samples_negative[1]):
                    detections.setdefault(virus, 0)
        for pathogen in ("Influenza", "SARS-CoV-2", "RSV", "HMPV"):
            values = {virus: value for virus, value in detections.items() if virus.startswith(pathogen)}
            published = re.search(rf"{key(pathogen)}(?: virus)? pozitivitasi arany(?:a)?\s+({NUMBER})%", segment)
            if published:
                values["positivity"] = quantity(published[1])
            if result := lab_result({"tests": tests, **values}):
                # Separate prose paragraphs can refer to distinct pathogens from the same sentinel panel.
                labs.setdefault(f"lab:{pathogen}", result)
    return labs


def article_observations(document: str, report: Week) -> dict[Week, dict]:
    page = html.fromstring(document)
    articles = page.xpath('//*[contains(concat(" ", normalize-space(@class), " "), " article-details ")]')
    if not articles:
        raise ValueError("ONI report article body is missing")
    article = articles[0]
    title = key(" ".join(article.xpath(".//h1//text()")))
    if table_week(title.rsplit(" - ", 1)[-1], report) != report:
        if not re.search(rf"\b{report[0]}\.\s*0?{report[1]}\.\s*het\b", title):
            raise ValueError(f"ONI report title does not match {report}: {title}")

    records: dict[Week, dict] = {report: {}}
    current = records[report]
    mislabelled: dict[str, dict] = {}
    syndrome = "ari"
    for table in article.xpath(".//table"):
        rows = table_rows(table)
        if not rows:
            continue
        header = [key(value) for value in rows[0]]
        body = rows[1:]
        found, columns = consultation_columns(header)
        if found:
            syndrome = found
            for week, row in numbered_rows(header, body, report):
                if values := table_values(row, columns):
                    records.setdefault(week, {})[found] = values
        elif header[0] == "korcsoport":
            # Older reports have ARI and ILI age tables without nationally reported age shares in newer issues.
            if syndrome == "ili" or re.search(r"influenzaszeru[^.]{0,150}korcsoport", key(table.getprevious().text_content()) if table.getprevious() is not None else ""):
                current.update(age_table(body, header))
        elif any("korhazak szama" in label for label in header):
            columns = {index: "icu" if "intenziv" in label else "admissions" for index, label in enumerate(header)
                       if "intenziv" in label or "felvett betegek" in label or "folvett betegek" in label}
            for week, row in numbered_rows(header, body, report):
                if values := table_values(row, columns):
                    records.setdefault(week, {})["sari"] = values
        elif any("sari miatt felvett" in label for label in header):
            for index, label in enumerate(header):
                if "igazolt" not in label:
                    continue
                pathogen = next((name for token, name in (("sars", "SARS-CoV-2"), ("rsv", "RSV"), ("influenza", "Influenza")) if token in label), None)
                if pathogen:
                    for week, row in numbered_rows(header, body, report, implicit=True):
                        if values := table_values(row, {index: pathogen}):
                            records.setdefault(week, {}).setdefault("sari_detections", {}).update(values)
        else:
            pathogen, columns = sentinel_columns(header)
            if not pathogen:
                continue
            numbered = [(week, row) for week, row in numbered_rows(header, body, report, implicit=True)
                        # A non-sentinel row (hospital/diagnostic submissions) is never the weekly sentinel sample.
                        if not any(token in key(row[0]) for token in ("korhaz", "diagnosztik"))]
            for index, (week, row) in enumerate(numbered):
                numbers = table_values(row, columns)
                complete = all(field in numbers for field in columns.values() if field != "positivity")
                values = lab_result(numbers, complete=complete)
                # Rolling tables run in ascending order and end with the report week. ONI has
                # mislabelled that last row (the 2026 W47 influenza table says "42. hét"); such a
                # row is held back and kept only if its sample count matches the report week's.
                previous = numbered[index - 1][0] if index else None
                if index == len(numbered) - 1 and previous and week <= previous and next_week(previous) == report:
                    if values:
                        mislabelled[f"lab:{pathogen}"] = values
                    continue
                # Rolling tables cover at most the report week and the four previous weeks.
                if (week_date(report) - week_date(week)).days > 28:
                    continue
                if values:
                    records.setdefault(week, {})[f"lab:{pathogen}"] = values

    report_samples = {values.get("tests") for field, values in current.items() if field.startswith("lab:")} - {None}
    for field, values in mislabelled.items():
        if field not in current and values.get("tests") in report_samples:
            current[field] = values

    paragraphs = [key(p.text_content()) for p in article.xpath(".//p[not(ancestor::table)]")]
    prose = " ".join(paragraphs)
    for field, term in (("ari", r"akut leguti fertozes"), ("ili", r"influenzaszeru")):
        values = current.setdefault(field, {})
        rate = re.search(rf"{term}[^.?!]{{0,120}}?100[. ]?000\s+fore\s+({NUMBER})", prose)
        count = re.search(rf"({NUMBER})\s+fo\s+fordult orvoshoz\s+{term}", prose)
        if field == "ili" and not count:
            count = re.search(rf"orvoshoz fordult betegek kozul\s+({NUMBER})\s+(?:fonel\s+)?{term}", prose)
        if field == "ari" and not count:
            count = re.search(rf"influenzaszeru[^.!?]{{0,45}}?,?\s+es\s+({NUMBER})\s+fo\s+{term}", prose)
        if count:
            values.setdefault("cases", quantity(count[1]))
        if rate:
            values.setdefault("rate_per_100k", quantity(rate[1]))
        if not values:
            current.pop(field)
    hospital = re.search(r"(\d+) fot vettek fel[^.]{0,115}?\bsari\b[^.]{0,75}?kozuluk (\d+) fo[^.]{0,40}?intenziv", prose)
    if hospital:
        current.setdefault("sari", {})
        current["sari"].setdefault("admissions", int(hospital[1]))
        current["sari"].setdefault("icu", int(hospital[2]))
    for field, value in prose_labs(paragraphs).items():
        current.setdefault(field, value)
    return {week: values for week, values in records.items() if values}


def build_entry(week: Week, observations: dict[str, tuple[Week, str, dict]]) -> dict:
    year, number = week
    season = year if number >= 40 else year - 1
    data = {field: value for field, (_, _, value) in observations.items()}
    provenance = {field: url for field, (_, url, _) in observations.items()}
    source_url = max(observations.values(), key=lambda item: (item[0] == week, item[0]))[1]
    weekly = [
        {"dataset": "NNGYK", "year": season, "week": number, "virus": syndrome, "region": "National", **data[field]}
        for field, syndrome in (("ari", ARI), ("ili", ILI)) if field in data
    ]
    virology = {"detections": [], "positivity": [], "tests": {}}
    for field, result in sorted(data.items()):
        if not field.startswith("lab:"):
            continue
        pathogen = field.split(":", 1)[1]
        virology["detections"].extend({"virus": virus, "detections": count} for virus, count in result["detections"].items())
        if result["positivity"] is not None:
            virology["positivity"].append({"virus": pathogen, "positivity": result["positivity"]})
        if result["tests"] is not None:
            virology["tests"][pathogen] = result["tests"]
    sari = {"week": number, **data.get("sari", {})}
    if "sari_detections" in data:
        sari["detections"] = data["sari_detections"]
    return {
        "source_url": source_url,
        "year": year,
        "week": number,
        "season_year": season,
        "payload": {
            "weekly": weekly,
            "sari": sari,
            "virology": virology,
            **{name: data[name] for name in ("ili_age_split", "ili_age_rates_per_100k") if name in data},
            "metadata": {"week": number, "calendar_year": year, "season_year": season, "sources": provenance},
        },
    }


def entry_week(entry: dict) -> Week:
    week = entry["week"]
    return entry.get("year", entry["season_year"] + (week < 40)), week


def update_reports(output: Path, *, sync_all: bool = False, fetch=read_page) -> int:
    existing = json.loads(output.read_text(encoding="utf-8")) if output.exists() else []
    entries = {entry_week(entry): entry for entry in existing}
    reports = discover_reports(fetch(INDEX_URL))
    latest = next(reversed(reports))
    recent = set(list(reports)[-RECENT_REPORTS:])
    selected = {week: url for week, url in reports.items() if sync_all or week in recent
                or not entries.get(week, {}).get("source_url")}

    def load_report(item):
        week, url = item
        try:
            return week, url, article_observations(fetch(url), week)
        except (OSError, ValueError) as error:
            print(f"[warn] ONI report {url}: {error}", file=sys.stderr)
            return week, url, None

    observations: dict[Week, dict] = {}
    fetched_own = set()
    with ThreadPoolExecutor(max_workers=6) as pool:
        for report, url, rows in pool.map(load_report, selected.items()):
            if rows is None:
                continue
            if rows.get(report):
                fetched_own.add(report)
            for week, fields in rows.items():
                for field, value in fields.items():
                    best = observations.setdefault(week, {}).get(field)
                    if best is None or (report == week, report) >= (best[0] == week, best[0]):
                        observations[week][field] = (report, url, value)

    if latest not in fetched_own:
        raise ValueError(f"Unable to read observations from the latest ONI report {latest[0]}-W{latest[1]:02d}")

    for week, fields in observations.items():
        if week not in entries or not entries[week].get("source_url") or week in fetched_own or week not in reports:
            entries[week] = build_entry(week, fields)
    snapshot = [entries[week] for week in sorted(entries)]
    if snapshot == existing:
        print(f"ONI data already current through {latest[0]}-W{latest[1]:02d}")
        return 0

    output.parent.mkdir(parents=True, exist_ok=True)
    # Replace the snapshot only after the new JSON is ready.
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(snapshot, file, ensure_ascii=False, indent=2)
            file.write("\n")
            file.close()
            temporary.chmod(stat.S_IMODE(output.stat().st_mode) if output.exists() else 0o644)
            temporary.replace(output)
        finally:
            temporary.unlink(missing_ok=True)
    print(f"Wrote {sum('source_url' in entry for entry in snapshot)} ONI weeks through {latest[0]}-W{latest[1]:02d} to {output}")
    return 0
