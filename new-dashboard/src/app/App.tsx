import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { buildDashboardSnapshot, createBundledDataSource, type DashboardDataSource } from "../data/adapter";
import { loadRuntimeDataSource } from "../data/runtime-source";
import { copy, type Language, type Page } from "./copy";
import { clinicalWeeks, dateLabel, ERVISS_URL, ONI_URL, shortWeekPeriod } from "./dashboard-data";
import { EuPage, HungaryPage, OverviewPage, type PageProps, type SeasonData } from "./Pages";
import { useFormFactor } from "./formFactor";

/** Icons for the iPhone Duo tab bar. */
const TAB_ICONS: Record<Page, string> = {
  overview: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  hungary: "M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  eu: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z",
};

type Theme = "system" | "light" | "dark";
interface Route { page: Page; section?: string }
const pages: Page[] = ["overview", "hungary", "eu"];

function routeFromLocation(): Route {
  const [page, section] = window.location.hash.replace(/^#\/?/, "").split("/");
  return { page: pages.find((candidate) => candidate === page) ?? "overview", section };
}

function stored(key: string) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function save(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* The URL still carries the active language. */ }
}

function updateQuery(key: string, value: string) {
  const url = new URL(window.location.href);
  url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, "", url);
}

function initialLanguage(): Language {
  const requested = new URLSearchParams(window.location.search).get("lang");
  return (requested ?? stored("rvd-lang")) === "hu" ? "hu" : "en";
}

function initialTheme(): Theme {
  const theme = stored("rvd-theme");
  return theme === "dark" || theme === "light" ? theme : "system";
}

function initialSeason() {
  const year = new URLSearchParams(window.location.search).get("season");
  return year && /^20\d{2}$/.test(year) ? Number(year) : undefined;
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    function sync() { setMatches(media.matches); }
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

function scrollToSection(section?: string) {
  if (section) {
    const target = document.getElementById(section);
    if (target) {
      target.scrollIntoView({ block: "start" });
      const heading = target.querySelector<HTMLElement>("h2, summary");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
      return;
    }
  }
  window.scrollTo({ top: 0 });
}

function Contents({ route, labels }: { route: Route; labels: typeof copy.en }) {
  const entries = route.page === "hungary"
    ? [["community", labels.community], ["hospital", labels.hospital], ["sentinel", labels.huLab], ["hu-wastewater", labels.wastewater], ["clinical-data", labels.weeklyHu]]
    : [["positivity", labels.euLab], ["detections", labels.detections], ["eu-data", labels.weeklyEu]];
  return <aside className="contents-rail">
    <nav aria-label={labels.onPage}>
      <h2>{labels.onPage}</h2>
      {entries.map(([id, title]) => {
        const href = `#/${route.page}/${id}`;
        return <a key={id} href={href} aria-current={route.section === id ? "location" : undefined}
          onClick={() => { if (window.location.hash === href) scrollToSection(id); }}>{title}</a>;
      })}
    </nav>
  </aside>;
}

export function App() {
  const [route, setRoute] = useState(routeFromLocation);
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [season, setSeason] = useState(initialSeason);
  const [source, setSource] = useState<DashboardDataSource | null>(null);
  const darkSystem = useMedia("(prefers-color-scheme: dark)");
  const compact = useMedia("(max-width: 700px)");
  const formFactor = useFormFactor();
  const dark = theme === "dark" || (theme === "system" && darkSystem);
  const t = copy[language];

  useEffect(() => {
    let mounted = true;
    loadRuntimeDataSource().then((result) => { if (mounted) setSource(result); })
      .catch(() => { if (mounted) setSource(createBundledDataSource()); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    function handleLocation() {
      setRoute(routeFromLocation());
      setLanguage(initialLanguage());
      setSeason(initialSeason());
    }
    window.addEventListener("hashchange", handleLocation);
    window.addEventListener("popstate", handleLocation);
    return () => {
      window.removeEventListener("hashchange", handleLocation);
      window.removeEventListener("popstate", handleLocation);
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.title = `${t[route.page]} · ${t.brand}`;
  }, [dark, language, route.page, t]);

  const ready = source != null;
  useEffect(() => { if (ready) scrollToSection(route.section); }, [ready, route.page, route.section]);

  const snapshot = useMemo(() => source ? buildDashboardSnapshot(source, season) : null, [source, season]);
  const rows = useMemo(() => source && snapshot ? clinicalWeeks(source, snapshot.selectedYear) : [], [snapshot, source]);
  const previous = useMemo<SeasonData | null>(() => {
    if (!source || !snapshot || !snapshot.availableYears.includes(snapshot.selectedYear - 1)) return null;
    const year = snapshot.selectedYear - 1;
    return { snapshot: buildDashboardSnapshot(source, year), rows: clinicalWeeks(source, year) };
  }, [snapshot, source]);
  const data: PageProps | null = snapshot ? { snapshot, rows, previous, labels: t, language, dark, compact } : null;
  const huWeek = rows[rows.length - 1]?.week ?? null;
  const euWeek = snapshot?.euVirology.latestWeek ?? null;
  const footerWeek = route.page === "eu" ? euWeek : huWeek;
  const nextTheme: Theme = theme === "light" ? "dark" : theme === "dark" ? "system" : "light";
  const themeLabel = (mode: Theme) => (mode === "light" ? t.light : mode === "dark" ? t.dark : t.system);
  const selectedTitle = route.page === "overview" ? t.overviewTitle : route.page === "hungary" ? t.hungaryTitle : t.euTitle;
  const selectedNote = route.page === "overview" ? null : route.page === "hungary" ? t.hungaryNote : t.euNote;

  function skip(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    document.getElementById("content")?.focus();
  }

  const heading = <header className={`page-heading ${route.page === "overview" ? "overview-heading" : "detail-heading"}`}>
    <div><h1>{selectedTitle}</h1>{selectedNote ? <p>{selectedNote}</p> : null}</div>
    <div className="heading-meta">
      <label className="season-control"><span>{t.season}</span>
        <select id="year-select" value={snapshot?.selectedYear ?? ""} disabled={!ready} onChange={(event) => {
          const next = Number(event.target.value);
          setSeason(next);
          updateQuery("season", String(next));
        }}>
          {snapshot ? [...snapshot.availableYears].reverse().map((year) => <option key={year} value={year}>{year}–{year + 1}</option>) : <option value="">–</option>}
        </select>
      </label>
    </div>
  </header>;

  const sourceNotice = source?.source === "bundled" && route.page !== "eu" ? <p className="data-notice" role="status">{t.sample}</p> : null;
  return <>
    <a className="skip-link" href="#content" onClick={skip}>{t.skip}</a>
    <header className="masthead">
      <div className="masthead-inner">
        <a className="brand" href="#/overview"><span className="brand-mark" aria-hidden="true"><img src="./virusicon.svg" alt="" width="22" height="22" /></span><span>{t.brand}</span></a>
        <nav className="main-nav" aria-label={t.nav}>
          {pages.map((page) => <a key={page} href={`#/${page}`} aria-current={page === route.page ? "page" : undefined}>{t[page]}</a>)}
        </nav>
        <div className="masthead-controls">
          <div className="preferences-control">
            <div className="segmented language-switch" role="group" aria-label={t.language}>
              {(["en", "hu"] as const).map((value) => <button key={value} type="button" aria-pressed={language === value} onClick={() => {
                setLanguage(value); save("rvd-lang", value); updateQuery("lang", value);
              }}>{value.toUpperCase()}</button>)}
            </div>
            <span className="preferences-divider" aria-hidden="true" />
            <button type="button" className="theme-cycle-button" onClick={() => { setTheme(nextTheme); save("rvd-theme", nextTheme); }}
              aria-label={`${t.theme}: ${themeLabel(theme)}. ${t.switchTo}: ${themeLabel(nextTheme)}`}
              title={`${t.theme}: ${themeLabel(theme)} → ${themeLabel(nextTheme)}`}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {theme === "light" ? <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>
                  : theme === "dark" ? <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
                  : <><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M8.5 20h7M12 16.5V20" /></>}
              </svg>
            </button>
          </div>
        </div>
      </div>
    </header>
    <main id="content" className={`shell page-${route.page}`} tabIndex={-1} aria-busy={!ready}>
      {route.page === "overview" ? <>
        {heading}{sourceNotice}
        {data ? <OverviewPage {...data} /> : <p className="panel loading-state" role="status">{t.loading}</p>}
      </> : <div className="detail-layout">
        {heading}
        <Contents route={route} labels={t} />
        <div className="detail-content" key={route.page}>
          {sourceNotice}
          {data ? (route.page === "hungary" ? <HungaryPage {...data} /> : <EuPage {...data} />)
            : <p className="panel loading-state" role="status">{t.loading}</p>}
        </div>
      </div>}
      <footer className="site-footer">
        <span className="footer-credit">{t.footerCredit}</span>
        <nav aria-label={t.sources}>
          <a target="_blank" rel="noreferrer" href={ONI_URL}>{t.oni} ↗</a>
          <a target="_blank" rel="noreferrer" href={ERVISS_URL}>{t.erviss} ↗</a>
        </nav>
        {snapshot && footerWeek != null ? <span className="footer-latest">{t.latestData}: {shortWeekPeriod(snapshot.selectedYear, footerWeek, language)}</span> : null}
        <span className="footer-updated">{t.dataUpdated}: <time dateTime={source?.updatedAt ?? undefined}>{dateLabel(source?.updatedAt, language)}</time></span>
      </footer>
    </main>
    {formFactor ? <nav className="duo-tab-bar" aria-label={t.nav}>
      {pages.map((page) => <a key={page} href={`#/${page}`} aria-current={page === route.page ? "page" : undefined}
        onClick={() => { if (page === route.page) window.scrollTo({ top: 0, behavior: "smooth" }); }}>
        <svg className="duo-tab-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={TAB_ICONS[page]} /></svg>
        <span>{t[page]}</span>
      </a>)}
    </nav> : null}
  </>;
}
