// Outlet registry: the ~40 Israeli outlets the site shows, their domains, feeds, and a DRAFT lean/owner.
//
// DRAFT — the lean and owner of each outlet are an editorial placement made from public sources and
// must be reviewed by Elad before launch (decision 8). Method: where the outlet's audience places itself
// in IDI media-consumption surveys, plus its owner's and editorial line's public description. Sector
// (Haredi, religious-Zionist, business, sports...) is a separate tag, not a point on the line.
// `lean: null` = not rated (sports, tech, local, unclear): counted as "unrated" in coverage bars.
// Owners marked "(verify)" were not confirmed against a current primary source.
//
// Shared sources, cited per outlet below by key:
//   IDI   = Israel Democracy Institute, media survey (June 2025), https://en.idi.org.il/articles/59940
//   RISJ  = Reuters Institute Digital News Report, Israel page, https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/israel
//   WOWN  = Wikipedia, "List of news media ownership in Israel", https://en.wikipedia.org/wiki/List_of_news_media_ownership_in_Israel
//   W:x   = the English Wikipedia article x (https://en.wikipedia.org/wiki/x); HW:x = Hebrew Wikipedia.
//
// Feeds: audited 2026-12-03 from this host and from a GitHub Actions runner (where the cron runs); method,
// numbers and every disabled feed's reason in docs/ingest.md. Each outlet has, in order of preference:
//   RSS      the outlet's own feed (has a lede and an image; often only its last 10-30 items),
//   SITEMAP  its Google News sitemap (every article of the last 2 days, title + time),
//   GOOGLE   a Google News `site:` search (works when the site blocks datacenter IPs; redirect links, no lede).
// `google: 'supplement'` fetches the site: search every run (the outlet's own feeds miss articles Google has);
// 'fallback' only while none of the outlet's other feeds is healthy; 'off' never (reason in googleOffReason).

export type Lean = 'LEFT' | 'CENTER_LEFT' | 'CENTER' | 'CENTER_RIGHT' | 'RIGHT';
export type Sector =
  | 'GENERAL'
  | 'BUSINESS'
  | 'SPORTS'
  | 'HAREDI'
  | 'RELIGIOUS_ZIONIST'
  | 'ARAB'
  | 'LOCAL'
  | 'OFFICIAL';

export interface FeedSeed {
  url: string;
  articleKind: 'FLASH' | 'ARTICLE';
  /** RSS (default) or a Google News SITEMAP. */
  type?: 'RSS' | 'SITEMAP';
  /** Lower runs first; fallbacks get a higher number. */
  priority?: number;
  /** Set to keep a known-broken feed on record without fetching it; `disabledReason` says why. */
  enabled?: boolean;
  disabledReason?: string;
}

/** How the outlet's Google News `site:` search feed is used (see the header). */
export type GoogleMode = 'supplement' | 'fallback' | 'off';

export interface OutletSeed {
  slug: string;
  /** Display name. */
  name: string;
  /** Other names seen in feeds and in the v1 data (matched case-insensitively; v1 rows are merged in). */
  aliases: string[];
  domain: string;
  lean: Lean | null;
  sector: Sector;
  owner: string | null;
  /** Where the lean and owner come from. */
  citation: string;
  feeds?: FeedSeed[];
  /** Default 'supplement'. */
  google?: GoogleMode;
  googleOffReason?: string;
  /** Google News query when `site:<domain>` is wrong (e.g. to exclude another outlet's subdomain). */
  googleQuery?: string;
}

export const OUTLETS: OutletSeed[] = [
  // ---- Left / centre-left ----
  {
    slug: 'haaretz',
    name: 'הארץ',
    aliases: ['Haaretz', 'haaretz.co.il'],
    domain: 'haaretz.co.il',
    lean: 'LEFT',
    sector: 'GENERAL',
    owner: 'Haaretz Group (Schocken family)',
    citation: 'RISJ ("the country\'s leading left-leaning newspaper"); W:Haaretz; WOWN',
    feeds: [
      { url: 'https://www.haaretz.co.il/cmlink/1.1470869', articleKind: 'ARTICLE' },
      { url: 'https://www.haaretz.co.il/news-sitemap-content.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  {
    slug: 'themarker',
    name: 'TheMarker',
    aliases: ['דה מרקר', 'themarker.com'],
    domain: 'themarker.com',
    lean: 'CENTER_LEFT',
    sector: 'BUSINESS',
    owner: 'Haaretz Group (Schocken family)',
    citation: 'W:TheMarker (Haaretz group business daily); WOWN',
    feeds: [
      { url: 'https://www.themarker.com/news-sitemap-content.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  {
    slug: 'davar',
    name: 'דבר',
    aliases: ['Davar', 'davar1.co.il', 'דבר ראשון'],
    domain: 'davar1.co.il',
    lean: 'CENTER_LEFT',
    sector: 'GENERAL',
    owner: 'Histadrut (General Federation of Labour)',
    citation: 'W:Davar (relaunched 2016 by the Histadrut, labour-movement line); WOWN',
  },
  {
    slug: 'local-call',
    name: 'שיחה מקומית',
    aliases: ['Local Call', 'mekomit.co.il'],
    domain: 'mekomit.co.il',
    lean: 'LEFT',
    sector: 'GENERAL',
    owner: '972 – Advancement of Citizen Journalism (non-profit)',
    citation: 'W:Local_Call (Hebrew sister site of +972 Magazine, left-wing)',
  },
  {
    slug: 'hamakom',
    name: 'המקום הכי חם בגיהנום',
    aliases: ['Ha-Makom', 'The Hottest Place in Hell', 'ha-makom.co.il'],
    domain: 'ha-makom.co.il',
    lean: 'CENTER_LEFT',
    sector: 'GENERAL',
    owner: 'Independent, reader-funded (verify)',
    citation: 'HW:המקום הכי חם בגיהנום (independent magazine; editorial line read as centre-left)',
    feeds: [
      { url: 'https://www.ha-makom.co.il/feed/', articleKind: 'ARTICLE' },
      { url: 'https://www.ha-makom.co.il/news-sitemap.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  // ---- Centre ----
  {
    slug: 'ynet',
    name: 'ynet',
    aliases: ['Ynet', 'ynet.co.il', 'ידיעות אחרונות', 'Yedioth Ahronoth'],
    domain: 'ynet.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Yedioth Ahronoth Group (Mozes family)',
    citation: 'IDI (most used online source, 40%, centrist audience); W:Ynet; WOWN',
    feeds: [
      { url: 'http://www.ynet.co.il/Integration/StoryRss1854.xml', articleKind: 'FLASH' },
      { url: 'http://www.ynet.co.il/Integration/StoryRss2.xml', articleKind: 'ARTICLE' },
      {
        url: 'https://www.ynet.co.il/iphone/json/api/20m/google_site_map/8-2-3-6-538-1208-550-544-4003',
        articleKind: 'ARTICLE',
        type: 'SITEMAP',
      },
    ],
    google: 'fallback',
  },
  {
    slug: 'calcalist',
    name: 'כלכליסט',
    aliases: ['Calcalist', 'calcalist.co.il'],
    domain: 'calcalist.co.il',
    lean: 'CENTER',
    sector: 'BUSINESS',
    owner: 'Yedioth Ahronoth Group (Mozes family)',
    citation: 'W:Calcalist; WOWN',
  },
  {
    slug: 'n12',
    name: 'N12',
    aliases: ['mako', 'חדשות 12', 'Channel 12', 'mako.co.il', 'N12 News', 'n12.co.il'],
    domain: 'mako.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Keshet Media Group',
    citation: 'IDI (second online source, 24%); W:Channel_12_(Israel); WOWN',
    feeds: [
      { url: 'https://rcs.mako.co.il/rss/news-israel.xml', articleKind: 'ARTICLE' },
      { url: 'https://rcs.mako.co.il/rss/news-military.xml', articleKind: 'ARTICLE' },
      { url: 'https://rcs.mako.co.il/rss/news-world.xml', articleKind: 'ARTICLE' },
      { url: 'https://rcs.mako.co.il/rss/news-law.xml', articleKind: 'ARTICLE' },
      { url: 'https://rcs.mako.co.il/rss/news-money.xml', articleKind: 'ARTICLE' },
      {
        url: 'https://storage.googleapis.com/mako-sitemaps/rssHomepage.xml',
        articleKind: 'FLASH',
        enabled: false,
        disabledReason: 'HTTP 404 since 2026-12 (mako moved news to n12.co.il, which has no feed or sitemap)',
      },
    ],
  },
  {
    slug: 'reshet-13',
    name: 'רשת 13',
    aliases: ['Reshet 13', 'חדשות 13', 'Channel 13', '13tv.co.il'],
    domain: '13tv.co.il',
    lean: 'CENTER_LEFT',
    sector: 'GENERAL',
    owner: 'Reshet Media (Len Blavatnik / Access Industries, verify after the 2026 takeover bid)',
    citation: 'W:Channel_13_(Israel); IDI (audience centre to centre-left); WOWN',
  },
  {
    slug: 'kan',
    name: 'כאן 11',
    aliases: ['כאן', 'Kan', 'Kan 11', 'כאן חדשות', 'kan.org.il'],
    domain: 'kan.org.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Israeli Public Broadcasting Corporation (public)',
    citation: 'IDI (highest trust, about 60%); W:Kan_(broadcaster)',
  },
  {
    slug: 'glz',
    name: 'גלי צה"ל',
    aliases: ['Galei Tzahal', 'Army Radio', 'גלצ', 'glz.co.il'],
    domain: 'glz.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Israel Defense Forces (public)',
    citation: 'W:Galei_Tzahal',
  },
  {
    slug: 'walla',
    name: 'וואלה',
    aliases: [
      'Walla',
      'Walla!',
      'וואלה!',
      'וואלה חדשות',
      'וואלה ספורט',
      'וואלה כסף',
      'וואלה טכנולוגיה',
      'walla.co.il',
    ],
    domain: 'walla.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Jerusalem Post Group (Eli Azur) since 2023 (verify)',
    citation: 'W:Walla!; WOWN (sold by Bezeq to Eli Azur, verify)',
    feeds: [
      { url: 'https://rss.walla.co.il/feed/22', articleKind: 'FLASH' },
      { url: 'https://rss.walla.co.il/feed/1', articleKind: 'ARTICLE' },
      { url: 'https://rss.walla.co.il/feed/2', articleKind: 'ARTICLE' },
      { url: 'https://www.walla.co.il/sitemap/today-all.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  {
    slug: 'globes',
    name: 'גלובס',
    aliases: ['Globes', 'globes.co.il'],
    domain: 'globes.co.il',
    lean: 'CENTER',
    sector: 'BUSINESS',
    owner: 'Globes Publisher Itonut (verify current owner)',
    citation: 'W:Globes; WOWN',
    feeds: [
      {
        url: 'https://www.globes.co.il/webservice/rss/rssfeeder.asmx/FeederNode?iID=585',
        articleKind: 'ARTICLE',
      },
      {
        url: 'https://www.globes.co.il/data/webservices/google-maps.ashx?language=he',
        articleKind: 'ARTICLE',
        type: 'SITEMAP',
      },
    ],
  },
  {
    slug: 'i24news',
    name: 'i24NEWS',
    aliases: ['i24', 'i24news.tv', 'i24news.co.il'],
    domain: 'i24news.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Altice (Patrick Drahi)',
    citation: 'W:I24NEWS_(Israel); WOWN',
    feeds: [
      { url: 'https://www.i24news.co.il/feed', articleKind: 'ARTICLE' },
      { url: 'https://www.i24news.co.il/news-sitemap.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  {
    slug: 'zman-israel',
    name: 'זמן ישראל',
    aliases: ['Zman Yisrael', 'Zman Israel', 'zman.co.il'],
    domain: 'zman.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'The Times of Israel',
    citation: 'W:The_Times_of_Israel (Hebrew sister site Zman Yisrael)',
    feeds: [{ url: 'https://www.zman.co.il/news-sitemap.xml', articleKind: 'ARTICLE', type: 'SITEMAP' }],
  },
  {
    slug: 'news1',
    name: 'News1 מחלקה ראשונה',
    aliases: ['News1', 'מחלקה ראשונה', 'news1.co.il'],
    domain: 'news1.co.il',
    lean: null,
    sector: 'GENERAL',
    owner: 'Yoav Yitzhak',
    citation: 'HW:News1 (investigative site; no clear left-right placement)',
  },
  {
    slug: 'ice',
    name: 'ice',
    aliases: ['ice (אייס)', 'אייס', 'ice.co.il'],
    domain: 'ice.co.il',
    lean: null,
    sector: 'BUSINESS',
    owner: null,
    citation: 'HW:ice (business and media news site; owner not confirmed)',
    feeds: [
      {
        url: 'https://www.ice.co.il/rss',
        articleKind: 'ARTICLE',
        enabled: false,
        disabledReason: 'stale: answers 200 but its newest item was over 24 h old on 2026-12-03',
      },
    ],
  },
  {
    slug: 'bizportal',
    name: 'ביזפורטל',
    aliases: ['Bizportal', 'bizportal.co.il'],
    domain: 'bizportal.co.il',
    lean: null,
    sector: 'BUSINESS',
    owner: null,
    citation: 'HW:ביזפורטל (financial site; owner not confirmed)',
  },
  // ---- Centre-right / right ----
  {
    slug: 'maariv',
    name: 'מעריב',
    aliases: ['Maariv', 'maariv.co.il'],
    domain: 'maariv.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'GENERAL',
    owner: 'Jerusalem Post Group (Eli Azur)',
    citation: 'W:Maariv_(newspaper); WOWN; IDI (audience centre to centre-right)',
    feeds: [
      { url: 'https://www.maariv.co.il/Rss/RssMivzakim', articleKind: 'FLASH' },
      { url: 'https://www.maariv.co.il/Rss/RssChadashot', articleKind: 'ARTICLE' },
    ],
    googleQuery: 'site:maariv.co.il -site:103fm.maariv.co.il -site:sport1.maariv.co.il',
  },
  {
    slug: '103fm',
    name: '103FM',
    aliases: ['רדיו 103', '103fm.maariv.co.il'],
    domain: '103fm.maariv.co.il',
    lean: 'CENTER',
    sector: 'GENERAL',
    owner: 'Jerusalem Post Group (Eli Azur) (verify)',
    citation: 'HW:103FM; WOWN',
  },
  {
    slug: 'israel-hayom',
    name: 'ישראל היום',
    aliases: ['Israel Hayom', 'היום', 'israelhayom.co.il'],
    domain: 'israelhayom.co.il',
    lean: 'RIGHT',
    sector: 'GENERAL',
    owner: 'Adelson family',
    citation: 'W:Israel_Hayom (pro-Netanyahu, most-read print daily); IDI; WOWN',
    feeds: [
      {
        url: 'https://www.israelhayom.co.il/rss',
        articleKind: 'ARTICLE',
        enabled: false,
        disabledReason: '403 Akamai bot block from datacenter IPs (our host and GitHub Actions, 2026-12-03)',
      },
    ],
  },
  {
    slug: 'c14',
    name: 'ערוץ 14',
    aliases: ['C14', 'Channel 14', 'עכשיו 14', 'Now 14', 'c14.co.il'],
    domain: 'c14.co.il',
    lean: 'RIGHT',
    sector: 'GENERAL',
    owner: 'Yitzhak Mirilashvili',
    citation:
      'W:Channel_14_(Israel) (described as right-wing, pro-government); IDI (trust 35% overall, 85% among its viewers)',
    feeds: [
      {
        url: 'https://www.c14.co.il/feed/?cat=flash',
        articleKind: 'FLASH',
        enabled: false,
        disabledReason:
          '403 Cloudflare bot challenge to non-browser clients (our host and GitHub Actions, 2026-12-03)',
      },
      {
        url: 'https://www.c14.co.il/feed/',
        articleKind: 'ARTICLE',
        enabled: false,
        disabledReason:
          '403 Cloudflare bot challenge to non-browser clients (our host and GitHub Actions, 2026-12-03)',
      },
    ],
  },
  {
    slug: 'arutz-7',
    name: 'ערוץ 7',
    aliases: ['Arutz 7', 'Arutz Sheva', 'INN', 'inn.co.il'],
    domain: 'inn.co.il',
    lean: 'RIGHT',
    sector: 'RELIGIOUS_ZIONIST',
    owner: 'Israel National News (Beit El yeshiva circle) (verify)',
    citation: 'W:Arutz_Sheva (religious-Zionist, right-wing); WOWN',
    feeds: [
      {
        url: 'https://www.inn.co.il/Rss.aspx',
        articleKind: 'ARTICLE',
        enabled: false,
        disabledReason:
          '403 from GitHub Actions IPs (works from other hosts; the cron runs on Actions), 2026-12-03',
      },
    ],
  },
  {
    slug: 'makor-rishon',
    name: 'מקור ראשון',
    aliases: ['Makor Rishon', 'makorrishon.co.il'],
    domain: 'makorrishon.co.il',
    lean: 'RIGHT',
    sector: 'RELIGIOUS_ZIONIST',
    owner: 'Israel Hayom group (Adelson family) (verify)',
    citation: 'W:Makor_Rishon (religious-Zionist, right-wing); WOWN',
  },
  {
    slug: 'kipa',
    name: 'כיפה',
    aliases: ['Kipa', 'kipa.co.il'],
    domain: 'kipa.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'RELIGIOUS_ZIONIST',
    owner: null,
    citation: 'HW:כיפה (אתר אינטרנט) (religious-Zionist portal)',
    feeds: [
      { url: 'https://www.kipa.co.il/rss.xml', articleKind: 'ARTICLE' },
      {
        url: 'https://www.kipa.co.il/sitemaps/sitemap_news_google.xml',
        articleKind: 'ARTICLE',
        type: 'SITEMAP',
      },
    ],
  },
  {
    slug: 'srugim',
    name: 'סרוגים',
    aliases: ['Srugim', 'srugim.co.il'],
    domain: 'srugim.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'RELIGIOUS_ZIONIST',
    owner: null,
    citation: 'HW:סרוגים (religious-Zionist news site)',
    feeds: [
      { url: 'https://www.srugim.co.il/feed', articleKind: 'ARTICLE' },
      { url: 'https://www.srugim.co.il/news-sitemap.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  {
    slug: 'mida',
    name: 'מידה',
    aliases: ['Mida', 'mida.org.il'],
    domain: 'mida.org.il',
    lean: 'RIGHT',
    sector: 'GENERAL',
    owner: 'Mida (non-profit)',
    citation: 'W:Mida_(website) (conservative / right-wing)',
    feeds: [{ url: 'https://mida.org.il/feed/', articleKind: 'ARTICLE' }],
  },
  // ---- Haredi press (sector tag; lean is a draft: these outlets back the right-wing coalition) ----
  {
    slug: 'kikar',
    name: 'כיכר השבת',
    aliases: ['Kikar HaShabbat', 'kikar.co.il'],
    domain: 'kikar.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: null,
    citation: 'W:Kikar_HaShabbat (largest Haredi news site)',
    feeds: [
      {
        url: 'https://a.kikar.co.il/v1/rss/articles/latest/rss2',
        articleKind: 'ARTICLE',
        enabled: false,
        disabledReason: 'robots.txt of a.kikar.co.il disallows it; the news sitemap lists the same articles',
      },
      { url: 'https://www.kikar.co.il/news-sitemap.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
    google: 'fallback',
  },
  {
    slug: 'bhol',
    name: 'בחדרי חרדים',
    aliases: ['Behadrei Haredim', 'bhol.co.il'],
    domain: 'bhol.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: null,
    citation: 'W:Behadrei_Haredim',
  },
  {
    slug: 'haredim10',
    name: 'חרדים10',
    // moved from haredim10.co.il (DNS gone) to ch10.co.il; Google News names it חרדים10 (2026-12-03)
    aliases: ['Haredim10', 'haredim10.co.il', 'ch10.co.il'],
    domain: 'ch10.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: null,
    citation: 'HW:חרדים10',
    // WordPress feed keeps the last 10 items (~3 h); homepage and sitemaps 403 to non-browsers
    feeds: [{ url: 'https://ch10.co.il/feed/', articleKind: 'ARTICLE' }],
  },
  {
    slug: 'jdn',
    name: 'JDN',
    aliases: ["ג'י די אן", 'jdn.co.il'],
    domain: 'jdn.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: null,
    citation: 'HW:JDN (Haredi news site)',
    feeds: [{ url: 'https://www.jdn.co.il/feed/', articleKind: 'ARTICLE' }],
  },
  {
    slug: 'hamechadesh',
    name: 'המחדש',
    aliases: ['Hamechadesh', 'hm-news.co.il'],
    domain: 'hm-news.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: null,
    citation: 'HW:המחדש',
    feeds: [{ url: 'https://hm-news.co.il/feed/', articleKind: 'ARTICLE' }],
  },
  {
    slug: 'hamodia',
    name: 'המודיע',
    aliases: ['Hamodia', 'hamodia.co.il'],
    domain: 'hamodia.co.il',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: 'Agudat Yisrael circle (verify)',
    citation: 'W:Hamodia (daily of Agudat Yisrael)',
    google: 'off',
    googleOffReason: 'site unreachable (DNS does not resolve, 2026-12-03) and absent from Google News',
  },
  {
    slug: 'chabad-info',
    name: 'חב"ד אינפו',
    aliases: ['Chabad Info', 'chabad.info'],
    domain: 'chabad.info',
    lean: 'RIGHT',
    sector: 'HAREDI',
    owner: null,
    citation: 'HW:חב"ד אינפו (Chabad news site)',
  },
  {
    slug: 'hidabroot',
    name: 'הידברות',
    aliases: ['Hidabroot', 'hidabroot.org'],
    domain: 'hidabroot.org',
    lean: 'CENTER_RIGHT',
    sector: 'HAREDI',
    owner: 'Hidabroot (non-profit)',
    citation: 'W:Hidabroot (Haredi outreach media)',
    feeds: [
      { url: 'https://www.hidabroot.org/rss', articleKind: 'ARTICLE' },
      { url: 'https://www.hidabroot.org/news-sitemap.xml', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  // ---- Not rated: sports, tech, local ----
  {
    slug: 'sport5',
    name: 'ספורט 5',
    aliases: ['Sport5', 'sport5.co.il'],
    domain: 'sport5.co.il',
    lean: null,
    sector: 'SPORTS',
    owner: 'RGE Group (verify)',
    citation: 'W:Sport_5; WOWN',
    feeds: [
      {
        url: 'https://www.sport5.co.il/sitemap/articles/news-sitemap.xml',
        articleKind: 'ARTICLE',
        type: 'SITEMAP',
      },
      {
        url: 'https://www.sport5.co.il/sitemap/nba/news-sitemap.xml',
        articleKind: 'ARTICLE',
        type: 'SITEMAP',
      },
    ],
  },
  {
    slug: 'sport1',
    name: 'ספורט 1',
    aliases: ['Sport1', 'sport1.co.il', 'sport1.maariv.co.il'],
    domain: 'sport1.maariv.co.il',
    lean: null,
    sector: 'SPORTS',
    owner: 'Charlton (verify)',
    citation: 'HW:ספורט 1; WOWN',
  },
  {
    slug: 'one',
    name: 'ONE',
    aliases: ['וואן', 'one.co.il'],
    domain: 'one.co.il',
    lean: null,
    sector: 'SPORTS',
    owner: null,
    citation: 'HW:ONE (אתר אינטרנט)',
    feeds: [
      { url: 'https://www.one.co.il/rss', articleKind: 'ARTICLE' },
      { url: 'https://www.one.co.il/sitemapnews', articleKind: 'ARTICLE', type: 'SITEMAP' },
    ],
  },
  {
    slug: 'geektime',
    name: 'גיקטיים',
    aliases: ['Geektime', 'geektime.co.il'],
    domain: 'geektime.co.il',
    lean: null,
    sector: 'GENERAL',
    owner: null,
    citation: 'HW:גיקטיים (tech news site)',
    feeds: [{ url: 'https://www.geektime.co.il/feed/', articleKind: 'ARTICLE' }],
  },
  {
    slug: 'haipo',
    name: 'חיפו',
    aliases: ['haipo.co.il', 'Haipo'],
    domain: 'haipo.co.il',
    lean: null,
    sector: 'LOCAL',
    owner: null,
    citation: 'Local Haifa news site (no political placement)',
  },
  {
    slug: 'idf',
    name: 'אתר צה"ל',
    aliases: ['idf.il', 'IDF'],
    domain: 'idf.il',
    lean: null,
    sector: 'OFFICIAL',
    owner: 'Israel Defense Forces (official)',
    citation: 'Official IDF site (primary source, not rated)',
  },
];

/** Google News Hebrew topic feeds: aggregators, so no source; each item names its outlet. */
export const AGGREGATOR_FEEDS: string[] = [
  'NATION',
  'WORLD',
  'BUSINESS',
  'TECHNOLOGY',
  'ENTERTAINMENT',
  'SPORTS',
  'SCIENCE',
  'HEALTH',
].map((t) => `https://news.google.com/rss/headlines/section/topic/${t}?hl=iw&gl=IL&ceid=IL:iw`);

/** Priority of an outlet's Google News `site:` feed: 50 = every run, 100 = fallback (pipeline FALLBACK_PRIORITY). */
export const GOOGLE_PRIORITY: Record<Exclude<GoogleMode, 'off'>, number> = { supplement: 50, fallback: 100 };

/** The outlet's Google News `site:` search over the last 3 hours (Hebrew edition; at most 100 items a query). */
export function googleSiteFeedUrl(o: OutletSeed): string {
  const q = o.googleQuery ?? `site:${o.domain}`;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:3h`)}&hl=he&gl=IL&ceid=IL:he`;
}
