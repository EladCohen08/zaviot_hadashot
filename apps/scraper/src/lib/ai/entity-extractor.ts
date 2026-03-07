/**
 * Hebrew Entity Extractor
 * Extracts locations, people, organizations, and numbers from Hebrew news headlines.
 * Used to augment embedding inputs and provide veto signals for graph clustering.
 * No external dependencies — pure regex + lookup tables.
 */

// ---------------------------------------------------------------------------
// Location alias map: normalize aliases to canonical form before comparison
// ---------------------------------------------------------------------------
const LOCATION_ALIASES: Record<string, string> = {
    'בירת ישראל': 'ירושלים',
    'העיר הקדושה': 'ירושלים',
    'עיר דוד': 'ירושלים',
    'הר הבית': 'ירושלים',
    'עיר העתיקה': 'ירושלים',
    'הכותל': 'ירושלים',
    'הרצועה': 'עזה',
    'רצועת עזה': 'עזה',
    'עזה סיטי': 'עזה',
    'הצפון': 'צפון',
    'הדרום': 'דרום',
    'גוש דן': 'תל אביב',
    'מטרופולין תל אביב': 'תל אביב',
    'מרכז הארץ': 'מרכז',
    'הגדה המערבית': 'גדה',
    'יהודה ושומרון': 'גדה',
    'השטחים': 'גדה',
    'בירת לבנון': 'ביירות',
    'הדאחייה': 'דאחייה',
    'ضاحية': 'דאחייה',
    'פרס': 'איראן',
    'טהרן': 'איראן',
    'תהרן': 'איראן',
    'ארץ הקודש': 'ישראל',
    'המדינה היהודית': 'ישראל',
  };
  
  // ---------------------------------------------------------------------------
  // Locations: countries, cities, regions, military zones
  // ---------------------------------------------------------------------------
  const LOCATIONS = new Set<string>([
    // Countries - conflict zone
    'איראן', 'לבנון', 'סוריה', 'עיראק', 'תימן', 'ירדן', 'מצרים',
    'קטאר', 'כווית', 'בחריין', 'סעודיה', 'אמירויות', 'טורקיה',
    'אפגניסטן', 'פקיסטן', 'לוב', 'תוניסיה', 'מרוקו',
  
    // Countries - global
    'ארה"ב', 'אמריקה', 'רוסיה', 'סין', 'גרמניה', 'צרפת',
    'בריטניה', 'אנגליה', 'אוקראינה', 'פולין', 'איטליה', 'ספרד',
    'הולנד', 'בלגיה', 'שווייץ', 'שבדיה', 'נורווגיה', 'דנמרק',
    'פינלנד', 'יוון', 'פורטוגל', 'אוסטריה', 'הונגריה', 'צ\'כיה',
    'קנדה', 'אוסטרליה', 'יפן', 'קוריאה', 'הודו', 'ברזיל',
    'ארגנטינה', 'מקסיקו', 'דרום אפריקה',
  
    // Israeli cities
    'ירושלים', 'תל אביב', 'חיפה', 'באר שבע', 'אשדוד', 'אשקלון',
    'נתניה', 'פתח תקווה', 'ראשון לציון', 'רמת גן', 'בני ברק',
    'חולון', 'בת ים', 'הרצליה', 'כפר סבא', 'רעננה', 'הוד השרון',
    'רחובות', 'לוד', 'רמלה', 'מודיעין', 'אילת', 'טבריה', 'נצרת',
    'עכו', 'נהריה', 'כרמיאל', 'צפת', 'קריית שמונה', 'מעלות',
    'אופקים', 'דימונה', 'ירוחם', 'מצפה רמון', 'ערד', 'שדרות',
    'נתיבות', 'אשכול', 'שער הנגב', 'שדות נגב', 'לכיש',
    'גדרה', 'יבנה', 'ראשל"צ', 'ת"א', 'ב"ש',
  
    // Israeli regions
    'גליל', 'גולן', 'נגב', 'ערבה', 'שרון', 'שפלה',
    'עמק יזרעאל', 'עמק הירדן', 'כרמל', 'הר חברון',
    'מישור החוף', 'בקעת הירדן',
  
    // Palestinian areas
    'עזה', 'רפיח', 'ג\'נין', 'שכם', 'טולכרם', 'קלקיליה',
    'רמאללה', 'אל עריש', 'חברון', 'בית לחם', 'יריחו',
    'בלטה', 'טובאס', 'סלפית', 'ביתוניא', 'בית חנינא',
    'שועפט', 'עיסאוויה', 'ג\'באליה', 'בית חנון', 'בית להיא',
    'דיר אל בלח', 'נוסיראת', 'מגאזי', 'בורייג\'', 'חאן יונס',
    'שג\'אעיה', 'זייתון', 'תל אל הווא',
  
    // Lebanese cities/areas
    'ביירות', 'דאחייה', 'בעלבק', 'צור', 'צידון', 'טריפולי',
    'נבטייה', 'מרג\'עיון', 'בנת ג\'ביל', 'כפר כילא',
    'דרום לבנון', 'בקעה',
  
    // Syrian cities
    'דמשק', 'חלב', 'חומס', 'לטקיה', 'דיר א-זור', 'א-תנף',
  
    // Iraqi cities
    'בגדד', 'בצרה', 'מוסול', 'ארביל',
  
    // Yemeni
    'סנעא', 'עדן', 'חודיידה',
  
    // Iranian cities
    'טהרן', 'תהרן', 'אספהאן', 'שיראז', 'משהד', 'תבריז',
    'נטנז', 'פורדו', 'בושהר', 'ארק',
  
    // Directions used as regions in Israeli news
    'צפון', 'דרום', 'מרכז', 'מזרח', 'מערב',
    'עורף', 'חזית', 'גבול',
  
    // Checkpoints / crossings
    'כרם שלום', 'ארז', 'אלנבי', 'קיסריה', 'ניצנה',
  
    // Water bodies
    'ים תיכון', 'ים סוף', 'ים כנרת', 'ירדן', 'ליטאני',
  ]);
  
  // ---------------------------------------------------------------------------
  // People: active politicians, military commanders, terror leaders
  // ---------------------------------------------------------------------------
  const PEOPLE = new Set<string>([
    // Israeli government
    'נתניהו', 'ביבי', 'גלנט', 'כ"ץ', 'כץ', 'סער', 'דרמר',
    'לוין', 'אריה דרעי', 'דרעי', 'סמוטריץ\'', 'סמוטריץ', 'בן גביר',
    'גנץ', 'אייזנקוט', 'לפיד', 'בנט', 'שקד', 'ליברמן',
    'הרצוג', 'גלנט', 'אדלשטיין', 'מיקי לוי', 'אורי מקלב',
    'יצחק הרצוג', 'יואב גלנט', 'ישראל כץ',
  
    // IDF commanders
    'הרמטכ"ל', 'הרמטכל', 'זמיר', 'הלוי', 'כוכבי',
    'אליעזר טולדנו', 'טולדנו', 'יהודה פוקס', 'פוקס',
    'תומר בר', 'אורי גורדין', 'גורדין',
  
    // Hamas / PIJ
    'סינוואר', 'יחיא סינוואר', 'מוחמד דף', 'דף',
    'ישמאעיל הנייה', 'הנייה', 'מוסא אבו מרזוק',
    'עזאם אל-אחמד', 'זיאד נח\'אלה', 'נח\'אלה',
  
    // Hezbollah
    'נסראללה', 'חסן נסראללה', 'נעים קאסם', 'קאסם',
    'פואד שוקר', 'שוקר', 'עלי קראקי', 'קראקי',
    'הסייד', 'ח\'מינאי', 'חמינאי', 'ח\'אמנאי',
  
    // Iranian leadership
    'חמינאי', 'ח\'מינאי', 'פזשכיאן', 'רייסי',
    'סולימאני', 'שריעתמדאר',
  
    // US / International
    'טראמפ', 'ביידן', 'בלינקן', 'סאליבן', 'אוסטין',
    'מקרון', 'שולץ', 'סונאק', 'בורל', 'גוטרש',
    'אבו מאזן', 'מחמוד עבאס', 'עבאס',
  
    // Palestinian Authority
    'מוחמד שתיה', 'מוחמד מוסטפא',
  ]);
  
  // ---------------------------------------------------------------------------
  // Organizations: military units, terror orgs, political parties, ministries
  // ---------------------------------------------------------------------------
  const ORGANIZATIONS = new Set<string>([
    // IDF
    'צהל', 'צה"ל', 'חיל האוויר', 'חיל הים', 'חיל השריון',
    'חיל הרגלים', 'פיקוד הצפון', 'פיקוד הדרום', 'פיקוד המרכז',
    'פיקוד העורף', 'אמ"ן', 'מוסד', 'שב"כ', 'מלמ"ב',
    'גדוד', 'חטיבה', 'אוגדה', 'גבעתי', 'נח"ל', 'גולני',
    'צנחנים', 'שייטת', 'מטכ"ל', 'אגמ"ר', 'ח"א', 'הימ"מ',
    'מד"א', 'הצלה', 'זק"א',
  
    // Terror organizations
    'חמאס', 'פת"ח', 'פלג', 'ג\'יהאד האסלאמי', 'הג\'יהאד',
    'חיזבאללה', 'חזבאללה', 'האנסאר', 'החות\'ים', 'חות\'ים',
    'דאעש', 'אל-קאעידה', 'הג\'יהאד הפלסטיני',
    'כוח נוח\'בה', 'נוח\'בה', 'כוח הרדואן', 'רדואן',
    'משמרות המהפכה', 'משמרות', 'פיל\'ק', 'פילק',
  
    // Political parties - Israel
    'הליכוד', 'ליכוד', 'יש עתיד', 'המחנה המדינתי',
    'הציונות הדתית', 'עוצמה יהודית', 'ש"ס', 'יהדות התורה',
    'אגודת ישראל', 'דגל התורה', 'ישראל ביתנו', 'העבודה',
    'מרץ', 'חד"ש', 'תע"ל', 'רע"מ', 'בל"ד', 'הרשימה המשותפת',
    'האופוזיציה', 'הקואליציה',
  
    // Israeli government bodies
    'הכנסת', 'הממשלה', 'בית המשפט', 'בג"ץ', 'השב"כ',
    'משטרה', 'המשטרה', 'היועמ"ש', 'הפרקליטות',
    'בנק ישראל', 'הבורסה', 'רשות המסים',
    'משרד הביטחון', 'משרד החוץ', 'משרד האוצר',
    'משרד הבריאות', 'משרד החינוך', 'משרד התחבורה',
  
    // International
    'נאט"ו', 'או"ם', 'אונר"א', 'אונרווא', 'האיחוד האירופי',
    'הבית הלבן', 'הקונגרס', 'הסנאט', 'פנטגון',
    'ה-CIA', 'ה-FBI', 'IAEA', 'המועצה לביטחון לאומי',
  
    // Media
    'ערוץ 12', 'ערוץ 13', 'ערוץ 14', 'כאן', 'גלץ',
    'ynet', 'וואלה', 'הארץ', 'ידיעות', 'מעריב',
    'ישראל היום', 'מקור ראשון',
  ]);
  
  // ---------------------------------------------------------------------------
  // Number patterns: catches "3 חיילים", "200 רקטות", "מיליארד דולר"
  // ---------------------------------------------------------------------------
  const NUMBER_PATTERNS: RegExp[] = [
    /\d+\s*(חיילים?|לוחמים?|הרוגים?|פצועים?|נרצחים?|קורבנות)/g,
    /\d+\s*(רקטות?|טילים?|כטב"מים?|מזל"טים?|פצצות?)/g,
    /\d+\s*(מיליארד|מיליון|אלף)\s*(דולר|שקל|יורו)/g,
    /\d+\s*%(אחוז)?/g,
    /\d+\s*(שנים?|חודשים?|ימים?|שעות?)/g,
  ];
  
  // ---------------------------------------------------------------------------
  // Core extraction logic
  // ---------------------------------------------------------------------------
  
  export interface ExtractedEntities {
    locations: string[];
    people: string[];
    organizations: string[];
    numbers: string[];
    // Canonical/normalized versions for comparison
    canonicalLocations: string[];
  }
  
  /**
   * Normalize a location string using the alias map.
   */
  function normalizeLocation(term: string): string {
    return LOCATION_ALIASES[term] ?? term;
  }
  
  /**
   * Extract all entities from a Hebrew headline.
   * Returns deduplicated, normalized lists.
   */
  export function extractEntities(title: string): ExtractedEntities {
    const locations: string[] = [];
    const people: string[] = [];
    const organizations: string[] = [];
    const numbers: string[] = [];
  
    // 1. Check alias map first (multi-word phrases)
    for (const [alias, canonical] of Object.entries(LOCATION_ALIASES)) {
      if (title.includes(alias)) {
        if (!locations.includes(canonical)) {
          locations.push(canonical);
        }
      }
    }
  
    // 2. Tokenize and check against sets
    // Split on spaces, punctuation, but keep Hebrew words intact
    const words = title.split(/[\s,.:;"'!?()\[\]{}<>\/\\|]+/).filter(Boolean);
  
    // Also try bigrams (two consecutive words) for multi-word entities
    const bigrams: string[] = [];
    for (let i = 0; i < words.length - 1; i++) {
      bigrams.push(`${words[i]} ${words[i + 1]}`);
    }
  
    // Trigrams for three-word entities
    const trigrams: string[] = [];
    for (let i = 0; i < words.length - 2; i++) {
      trigrams.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
    }
  
    const allCandidates = [...trigrams, ...bigrams, ...words];
  
    for (const candidate of allCandidates) {
      const normalized = normalizeLocation(candidate);
  
      if (LOCATIONS.has(candidate) || LOCATIONS.has(normalized)) {
        const loc = LOCATIONS.has(normalized) ? normalized : candidate;
        if (!locations.includes(loc)) locations.push(loc);
      }
  
      if (PEOPLE.has(candidate)) {
        if (!people.includes(candidate)) people.push(candidate);
      }
  
      if (ORGANIZATIONS.has(candidate)) {
        if (!organizations.includes(candidate)) organizations.push(candidate);
      }
    }
  
    // 3. Extract numbers
    for (const pattern of NUMBER_PATTERNS) {
      const matches = title.match(pattern);
      if (matches) {
        for (const m of matches) {
          if (!numbers.includes(m)) numbers.push(m);
        }
      }
    }
  
    // Canonical locations = normalized, deduped
    const canonicalLocations = [...new Set(locations.map(normalizeLocation))];
  
    return { locations, people, organizations, numbers, canonicalLocations };
  }
  
  /**
   * Build augmented embedding input from title + extracted entities.
   * Amplifies entity signals so the model separates events by location/actor.
   *
   * Example output:
   * "Title: צהל תקף מטרות בביירות
   *  Locations: לבנון, ביירות
   *  Organizations: צהל
   *  People: נסראללה"
   */
  export function buildAugmentedEmbeddingInput(title: string): string {
    const entities = extractEntities(title);
    const parts: string[] = [`Title: ${title}`];
  
    if (entities.canonicalLocations.length > 0) {
      parts.push(`Locations: ${entities.canonicalLocations.join(', ')}`);
    }
    if (entities.organizations.length > 0) {
      parts.push(`Organizations: ${entities.organizations.join(', ')}`);
    }
    if (entities.people.length > 0) {
      parts.push(`People: ${entities.people.join(', ')}`);
    }
  
    return parts.join('\n');
  }
  
  /**
   * Check if two articles have a location conflict.
   * Returns true if both have locations AND they share NO locations.
   * Used as a hard veto in graph clustering.
   */
  export function hasLocationConflict(titleA: string, titleB: string): boolean {
    const entitiesA = extractEntities(titleA);
    const entitiesB = extractEntities(titleB);
  
    // If either article has no detected location, don't veto
    if (entitiesA.canonicalLocations.length === 0) return false;
    if (entitiesB.canonicalLocations.length === 0) return false;
  
    // Check for any shared location
    const locSetA = new Set(entitiesA.canonicalLocations);
    const hasShared = entitiesB.canonicalLocations.some((loc) => locSetA.has(loc));
  
    return !hasShared;
  }
  
  /**
   * Check if two articles have a person conflict.
   * Returns true if both mention people AND share no people.
   * Weaker signal than location — used as soft penalty not hard veto.
   */
  export function hasPeopleConflict(titleA: string, titleB: string): boolean {
    const entitiesA = extractEntities(titleA);
    const entitiesB = extractEntities(titleB);
  
    if (entitiesA.people.length === 0) return false;
    if (entitiesB.people.length === 0) return false;
  
    const peopleSetA = new Set(entitiesA.people);
    const hasShared = entitiesB.people.some((p) => peopleSetA.has(p));
  
    return !hasShared;
  }
  
  /**
   * Compute an entity overlap score between two titles (0-1).
   * Higher = more shared entities = stronger signal they're the same event.
   * Used to boost edge weights in the graph, not as a standalone signal.
   */
  export function entityOverlapScore(titleA: string, titleB: string): number {
    const a = extractEntities(titleA);
    const b = extractEntities(titleB);
  
    const allA = new Set([...a.canonicalLocations, ...a.people, ...a.organizations]);
    const allB = new Set([...b.canonicalLocations, ...b.people, ...b.organizations]);
  
    if (allA.size === 0 && allB.size === 0) return 0.5; // neutral — no info either way
    if (allA.size === 0 || allB.size === 0) return 0.3; // one has no entities — slight penalty
  
    let shared = 0;
    for (const entity of allA) {
      if (allB.has(entity)) shared++;
    }
  
    const union = new Set([...allA, ...allB]).size;
    return shared / union; // Jaccard similarity
  }