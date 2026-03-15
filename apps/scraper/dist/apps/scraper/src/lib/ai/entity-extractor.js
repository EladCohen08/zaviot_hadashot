"use strict";
/**
 * Hebrew Entity Extractor v2
 * Extracts locations, people, organizations, and numbers from Hebrew news headlines.
 * Used to augment embedding inputs and provide veto signals for graph clustering.
 * No external dependencies — pure regex + lookup tables.
 *
 * v2 fixes:
 * - Hebrew prefix stripping (ב, ל, מ, ה, ו, כ, ש and combinations)
 * - Expanded people: tech billionaires, world leaders, Israeli figures
 * - Expanded locations: more Israeli cities, more global
 * - Expanded organizations
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractEntities = extractEntities;
exports.buildAugmentedEmbeddingInput = buildAugmentedEmbeddingInput;
exports.hasLocationConflict = hasLocationConflict;
exports.hasPeopleConflict = hasPeopleConflict;
exports.entityOverlapScore = entityOverlapScore;
// ---------------------------------------------------------------------------
// Hebrew preposition/article prefixes — stripped before lookup
// ---------------------------------------------------------------------------
const HEBREW_PREFIXES = [
    'מה', 'וב', 'וה', 'שב', 'של', 'לה', 'בה', // 2-char first
    'ב', 'ל', 'מ', 'ה', 'ו', 'כ', 'ש', // 1-char
];
function stripPrefix(word) {
    const variants = [word];
    for (const prefix of HEBREW_PREFIXES) {
        if (word.startsWith(prefix) && word.length > prefix.length + 1) {
            variants.push(word.slice(prefix.length));
        }
    }
    return variants;
}
// ---------------------------------------------------------------------------
// Location alias map: normalize aliases to canonical form before comparison
// ---------------------------------------------------------------------------
const LOCATION_ALIASES = {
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
    'דאחיה': 'דאחייה',
    'הדאחיה': 'דאחייה',
    'ضاحية': 'דאחייה',
    'פרס': 'איראן',
    'טהרן': 'איראן',
    'תהרן': 'איראן',
    'טהראן': 'איראן',
    'ארץ הקודש': 'ישראל',
    'המדינה היהודית': 'ישראל',
    'הממלכה המאוחדת': 'בריטניה',
    'ארצות הברית': 'ארה"ב',
    'וושינגטון': 'ארה"ב',
    'הבית הלבן': 'ארה"ב',
    'קרמלין': 'רוסיה',
    'מוסקבה': 'רוסיה',
    'בייג\'ינג': 'סין',
    'פקין': 'סין',
};
// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------
const LOCATIONS = new Set([
    // Israel
    'ישראל',
    // Countries - conflict zone
    'איראן', 'לבנון', 'סוריה', 'עיראק', 'תימן', 'ירדן', 'מצרים',
    'קטאר', 'כווית', 'בחריין', 'סעודיה', 'אמירויות', 'טורקיה',
    'אפגניסטן', 'פקיסטן', 'לוב', 'תוניסיה', 'מרוקו', 'אלג\'יריה',
    'עומאן',
    // Countries - global
    'ארה"ב', 'אמריקה', 'רוסיה', 'סין', 'גרמניה', 'צרפת',
    'בריטניה', 'אנגליה', 'אוקראינה', 'פולין', 'איטליה', 'ספרד',
    'הולנד', 'בלגיה', 'שווייץ', 'שבדיה', 'נורווגיה', 'דנמרק',
    'פינלנד', 'יוון', 'פורטוגל', 'אוסטריה', 'הונגריה', "צ'כיה",
    'קנדה', 'אוסטרליה', 'יפן', 'קוריאה', 'הודו', 'ברזיל',
    'ארגנטינה', 'מקסיקו', 'דרום אפריקה', 'ניגריה', 'אתיופיה',
    'אינדונזיה', 'מלזיה', 'תאילנד', 'וייטנאם', 'פיליפינים',
    // Israeli cities
    'ירושלים', 'תל אביב', 'חיפה', 'באר שבע', 'אשדוד', 'אשקלון',
    'נתניה', 'פתח תקווה', 'ראשון לציון', 'רמת גן', 'בני ברק',
    'חולון', 'בת ים', 'הרצליה', 'כפר סבא', 'רעננה', 'הוד השרון',
    'רחובות', 'לוד', 'רמלה', 'מודיעין', 'אילת', 'טבריה', 'נצרת',
    'עכו', 'נהריה', 'כרמיאל', 'צפת', 'קריית שמונה', 'מעלות',
    'אופקים', 'דימונה', 'ירוחם', 'מצפה רמון', 'ערד', 'שדרות',
    'נתיבות', 'אשכול', 'שער הנגב', 'שדות נגב', 'לכיש',
    'גדרה', 'יבנה', 'ראשל"צ', 'ת"א', 'ב"ש', 'קריית גת',
    'קריית ביאליק', 'קריית אתא', 'קריית מוצקין', 'עפולה',
    'בית שאן', 'זכרון יעקב', 'פרדס חנה', 'חדרה', 'טירת כרמל',
    'מגדל העמק', 'יוקנעם', 'בית שמש', 'מעלה אדומים',
    'אריאל', 'עומר', 'מיתר', 'להבים', 'כפר יונה',
    // Israeli regions
    'גליל', 'גולן', 'נגב', 'ערבה', 'שרון', 'שפלה',
    'עמק יזרעאל', 'עמק הירדן', 'כרמל', 'הר חברון',
    'מישור החוף', 'בקעת הירדן',
    // Palestinian areas
    'עזה', 'רפיח', "ג'נין", 'שכם', 'טולכרם', 'קלקיליה',
    'רמאללה', 'אל עריש', 'חברון', 'בית לחם', 'יריחו',
    'בלטה', 'טובאס', 'סלפית', 'ביתוניא', 'בית חנינא',
    'שועפט', 'עיסאוויה', "ג'באליא", 'בית חנון', 'בית להיא',
    'דיר אל בלח', 'נוסיראת', 'מגאזי', "בורייג'", 'חאן יונס',
    "שג'אעיה", 'זייתון', 'תל אל הווא',
    // Lebanese cities/areas
    'ביירות', 'דאחייה', 'בעלבק', 'צור', 'צידון', 'טריפולי',
    'נבטייה', "מרג'עיון", "בנת ג'ביל", 'כפר כילא',
    'דרום לבנון', 'בקעה',
    // Syrian cities
    'דמשק', 'חלב', 'חומס', 'לטקיה', 'דיר א-זור', 'א-תנף',
    // Iraqi cities
    'בגדד', 'בצרה', 'מוסול', 'ארביל',
    // Yemeni
    'סנעא', 'עדן', 'חודיידה',
    // Iranian cities
    'טהרן', 'תהרן', 'אספהאן', 'שיראז', 'משהד', 'תבריז',
    'נטנז', 'פורדו', 'בושהר', 'ארק', 'קום',
    // Global cities
    'וושינגטון', 'ניו יורק', 'לונדון', 'פריז', 'ברלין',
    'מוסקבה', 'בייג\'ינג', 'טוקיו', 'ריאד', 'אבו דאבי',
    'דובאי', 'אנקרה', 'קהיר',
    // Directions / regions
    'צפון', 'דרום', 'מרכז', 'מזרח', 'מערב',
    'עורף', 'חזית', 'גבול',
    // Checkpoints / crossings
    'כרם שלום', 'ארז', 'אלנבי', 'קיסריה', 'ניצנה',
    // Water bodies
    'ים תיכון', 'ים סוף', 'ים כנרת', 'ירדן', 'ליטאני',
    'מפרץ פרס', 'הים האדום',
]);
// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------
const PEOPLE = new Set([
    // Israeli government & politics
    'נתניהו', 'ביבי', 'גלנט', 'כ"ץ', 'כץ', 'סער', 'דרמר',
    'לוין', 'אריה דרעי', 'דרעי', "סמוטריץ'", 'סמוטריץ', 'בן גביר',
    'גנץ', 'אייזנקוט', 'לפיד', 'בנט', 'שקד', 'ליברמן',
    'הרצוג', 'אדלשטיין', 'מיקי לוי', 'אורי מקלב',
    'יצחק הרצוג', 'יואב גלנט', 'ישראל כץ', 'עמיר אוחנה',
    'נפתלי בנט', 'יאיר לפיד', 'גדעון סער',
    // IDF commanders
    'הרמטכ"ל', 'הרמטכל', 'זמיר', 'הלוי', 'כוכבי',
    'אליעזר טולדנו', 'טולדנו', 'יהודה פוקס', 'פוקס',
    'תומר בר', 'אורי גורדין', 'גורדין', 'אייל זמיר',
    'הרצי הלוי', 'אפי דפרין', 'דניאל הגרי', 'אביחי אדרעי',
    // Hamas / PIJ
    'סינוואר', 'יחיא סינוואר', 'מוחמד דף', 'דף',
    'ישמאעיל הנייה', 'הנייה', 'מוסא אבו מרזוק',
    "זיאד נח'אלה", "נח'אלה",
    // Hezbollah
    'נסראללה', 'חסן נסראללה', 'נעים קאסם', 'קאסם',
    'פואד שוקר', 'שוקר', 'עלי קראקי', 'קראקי',
    "ח'מינאי", 'חמינאי', "ח'אמנאי",
    // Iranian leadership
    'פזשכיאן', 'רייסי', 'סולימאני',
    // US leaders & officials
    'טראמפ', 'ביידן', 'בלינקן', 'סאליבן', 'אוסטין',
    'דונלד טראמפ', 'רוביו', 'מארקו רוביו',
    'וואנס', 'האריס', 'קמלה האריס', 'אובמה',
    // European leaders
    'מקרון', 'שולץ', 'סונאק', 'בורל', 'גוטרש',
    'סטארמר', 'אורבן', 'מלוני', 'פון דר ליין',
    // Russian / Chinese
    'פוטין', 'ולדימיר פוטין', 'לברוב', 'מדבדב',
    "שי ג'ינפינג", 'שי',
    // Palestinian Authority
    'אבו מאזן', 'מחמוד עבאס', 'עבאס',
    // Regional leaders
    'בן סלמאן', 'מוחמד בן סלמאן',
    'אל-סיסי', 'ארדואן', 'בן זאיד',
    // Tech billionaires
    'מאסק', 'אילון מאסק', 'אילון',
    'צוקרברג', 'מארק צוקרברג',
    'בזוס', "ג'ף בזוס",
    'גייטס', 'ביל גייטס',
    'אלטמן', 'סם אלטמן',
    "ג'ובס", "סטיב ג'ובס",
    "פיצ'אי", "סונדאר פיצ'אי",
    'נדלה', 'סאטיה נדלה',
    'הואנג', "ג'נסן הואנג",
]);
// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------
const ORGANIZATIONS = new Set([
    // IDF
    'צהל', 'צה"ל', 'חיל האוויר', 'חיל הים', 'חיל השריון',
    'חיל הרגלים', 'פיקוד הצפון', 'פיקוד הדרום', 'פיקוד המרכז',
    'פיקוד העורף', 'אמ"ן', 'מוסד', 'שב"כ', 'מלמ"ב',
    'גדוד', 'חטיבה', 'אוגדה', 'גבעתי', 'נח"ל', 'גולני',
    'צנחנים', 'שייטת', 'מטכ"ל', 'אגמ"ר', 'ח"א', 'הימ"מ',
    'מד"א', 'הצלה', 'זק"א', 'להב 433',
    'יחידה 8200', '8200',
    // Terror organizations
    'חמאס', 'פת"ח', "ג'יהאד האסלאמי", "הג'יהאד",
    'חיזבאללה', 'חזבאללה', "החות'ים", "חות'ים",
    'דאעש', 'אל-קאעידה', "הג'יהאד הפלסטיני",
    "כוח נוח'בה", "נוח'בה", 'כוח הרדואן', 'רדואן',
    'משמרות המהפכה', 'משמרות', 'פילק',
    // Political parties - Israel
    'הליכוד', 'ליכוד', 'יש עתיד', 'המחנה המדינתי',
    'הציונות הדתית', 'עוצמה יהודית', 'ש"ס', 'יהדות התורה',
    'אגודת ישראל', 'דגל התורה', 'ישראל ביתנו', 'העבודה',
    'מרץ', 'חד"ש', 'תע"ל', 'רע"מ', 'בל"ד',
    'האופוזיציה', 'הקואליציה',
    // Israeli institutions
    'הכנסת', 'הממשלה', 'בית המשפט', 'בג"ץ', 'השב"כ',
    'משטרה', 'המשטרה', 'היועמ"ש', 'הפרקליטות',
    'בנק ישראל', 'הבורסה', 'רשות המסים',
    'משרד הביטחון', 'משרד החוץ', 'משרד האוצר',
    'משרד הבריאות', 'משרד החינוך', 'משרד התחבורה',
    'מכון ויצמן', 'האוניברסיטה העברית', 'הטכניון',
    'תעשייה אווירית', 'אלביט', 'רפאל', 'IAI',
    // International bodies
    'נאט"ו', 'או"ם', 'אונר"א', 'אונרווא', 'האיחוד האירופי',
    'הבית הלבן', 'הקונגרס', 'הסנאט', 'פנטגון',
    'ה-CIA', 'ה-FBI', 'IAEA', 'המועצה לביטחון לאומי',
    'G7', 'G20', 'מועצת הביטחון',
    // Tech companies
    'אפל', 'גוגל', 'מיקרוסופט', 'אמזון', 'מטא', 'פייסבוק',
    'טוויטר', 'טסלה', 'אנבידיה', 'אינטל',
    'OpenAI', 'אנתרופיק',
    'וואטסאפ', 'אינסטגרם', 'טיקטוק', 'יוטיוב',
    'צ\'ק פוינט', 'פאלו אלטו', 'סייברארק',
    'מובילאיי', 'בזק', 'פרטנר', 'סלקום', 'הוט',
    // Media
    'ערוץ 12', 'ערוץ 13', 'ערוץ 14', 'כאן', 'גלץ',
    'ynet', 'וואלה', 'הארץ', 'ידיעות', 'מעריב',
    'ישראל היום', 'מקור ראשון', 'גלובס', 'כלכליסט',
    'CNN', 'BBC', 'אל-ג\'זירה', 'רויטרס', 'AP',
]);
function normalizeLocation(term) {
    return LOCATION_ALIASES[term] ?? term;
}
function extractEntities(title) {
    const locations = [];
    const people = [];
    const organizations = [];
    const numbers = [];
    // 1. Alias map first (multi-word phrases)
    for (const [alias, canonical] of Object.entries(LOCATION_ALIASES)) {
        if (title.includes(alias)) {
            if (!locations.includes(canonical)) {
                locations.push(canonical);
            }
        }
    }
    // 2. Tokenize
    const words = title.split(/[\s,.:;!?()\[\]{}<>\/\\|]+/).filter(Boolean);
    const bigrams = [];
    for (let i = 0; i < words.length - 1; i++) {
        bigrams.push(`${words[i]} ${words[i + 1]}`);
    }
    const trigrams = [];
    for (let i = 0; i < words.length - 2; i++) {
        trigrams.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
    }
    const rawCandidates = [...trigrams, ...bigrams, ...words];
    // 3. Expand with prefix-stripped variants
    const allCandidates = [];
    for (const c of rawCandidates) {
        for (const v of stripPrefix(c)) {
            if (!allCandidates.includes(v))
                allCandidates.push(v);
        }
    }
    for (const candidate of allCandidates) {
        const normalized = normalizeLocation(candidate);
        if (LOCATIONS.has(candidate) || LOCATIONS.has(normalized)) {
            const loc = LOCATIONS.has(normalized) ? normalized : candidate;
            if (!locations.includes(loc))
                locations.push(loc);
        }
        if (PEOPLE.has(candidate) && !people.includes(candidate)) {
            people.push(candidate);
        }
        if (ORGANIZATIONS.has(candidate) && !organizations.includes(candidate)) {
            organizations.push(candidate);
        }
    }
    // 4. Numbers
    const NUMBER_PATTERNS = [
        /\d+\s*(חיילים?|לוחמים?|הרוגים?|פצועים?|נרצחים?|קורבנות)/g,
        /\d+\s*(רקטות?|טילים?|כטב"מים?|מזל"טים?|פצצות?|משגרים?)/g,
        /\d+\s*(מיליארד|מיליון|אלף)\s*(דולר|שקל|יורו)/g,
        /\d+\s*%(אחוז)?/g,
        /\d+\s*(שנים?|חודשים?|ימים?|שעות?|דקות?)/g,
        /\d+\s*(מטרות?|אתרים?|בסיסים?|מחסנים?)/g,
    ];
    for (const pattern of NUMBER_PATTERNS) {
        const matches = title.match(pattern);
        if (matches) {
            for (const m of matches) {
                if (!numbers.includes(m))
                    numbers.push(m);
            }
        }
    }
    const canonicalLocations = [...new Set(locations.map(normalizeLocation))];
    return { locations, people, organizations, numbers, canonicalLocations };
}
function buildAugmentedEmbeddingInput(title) {
    const entities = extractEntities(title);
    const parts = [`Title: ${title}`];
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
function hasLocationConflict(titleA, titleB) {
    const entitiesA = extractEntities(titleA);
    const entitiesB = extractEntities(titleB);
    if (entitiesA.canonicalLocations.length === 0)
        return false;
    if (entitiesB.canonicalLocations.length === 0)
        return false;
    const locSetA = new Set(entitiesA.canonicalLocations);
    const hasShared = entitiesB.canonicalLocations.some((loc) => locSetA.has(loc));
    return !hasShared;
}
function hasPeopleConflict(titleA, titleB) {
    const entitiesA = extractEntities(titleA);
    const entitiesB = extractEntities(titleB);
    if (entitiesA.people.length === 0)
        return false;
    if (entitiesB.people.length === 0)
        return false;
    const peopleSetA = new Set(entitiesA.people);
    const hasShared = entitiesB.people.some((p) => peopleSetA.has(p));
    return !hasShared;
}
function entityOverlapScore(titleA, titleB) {
    const a = extractEntities(titleA);
    const b = extractEntities(titleB);
    const allA = new Set([...a.canonicalLocations, ...a.people, ...a.organizations]);
    const allB = new Set([...b.canonicalLocations, ...b.people, ...b.organizations]);
    if (allA.size === 0 && allB.size === 0)
        return 0.5;
    if (allA.size === 0 || allB.size === 0)
        return 0.3;
    let shared = 0;
    for (const entity of allA) {
        if (allB.has(entity))
            shared++;
    }
    const union = new Set([...allA, ...allB]).size;
    return shared / union;
}
