"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GOLDEN_HEADLINES = void 0;
/**
 * Dynamic Threshold Multi-Evaluator ("Accuracy Sweeper")
 * Accepts a sequence of thresholds from CLI (e.g. npm run test:thresholds 0.85 0.9 0.95 0.975)
 * and evaluates precision/recall for each. Includes "Hairball Proof" for hard negatives.
 */
require("dotenv/config");
const matcher_1 = require("./lib/ai/matcher");
const embeddings_1 = require("./lib/ai/embeddings");
/** Golden Dataset: ~40 Hebrew headlines across 8 distinct categories */
exports.GOLDEN_HEADLINES = [
    // Event 1 – IDF Gaza
    {
        text: 'צה"ל מעמיק את הפעולה הקרקעית נגד יעדי חמאס ברצועת עזה',
        lede: 'לוחמי חטיבת גבעתי השמידו מנהרות טרור במרכז רצועת עזה.',
        eventId: 1,
    },
    {
        text: 'תקיפה ישראלית נגד מפקדות מחבלים ברצועת עזה הלילה',
        lede: 'חיל האוויר תקף מתחם פיקוד ושליטה של חמאס בתוך בית ספר בדיר אל בלח.',
        eventId: 1,
    },
    {
        text: 'הקשב באיראן, וחמאס מנצל זאת: התחבולות של צה"ל בעזה',
        lede: 'כוחות אוגדה 162 ממשיכים לתמרן במרחב רפיח וג\'באליה.',
        eventId: 1,
    },
    {
        text: 'חמישה מחבלים חוסלו במבצע צבאי בשכונת שג\'אעיה',
        lede: 'כוחות צה"ל נתקלו בחוליה חמושה במרכז עזה והשיבו אש.',
        eventId: 1,
    },
    {
        text: 'מנהרת טרור נתגלתה מתחת לבית ספר UNRWA בצפון הרצועה',
        lede: 'חיל ההנדסה פוצץ את המנהרה שאורכה מאות מטרים.',
        eventId: 1,
    },
    // Event 2 – IDF Lebanon
    {
        text: 'צה"ל: בין מפקדות חיזבאללה שהותקפו, גם כזו ששימשה את משמרות המהפכה',
        lede: 'חיל האוויר השלים גל תקיפות בדאחייה בביירות נגד תשתיות טרור.',
        eventId: 2,
    },
    {
        text: 'הפצצות כבדות בביירות: הדאחייה ננטשה לאחר תקיפות חיל האוויר',
        lede: 'עשן כבד מיתמר מעל בירת לבנון לאחר סדרת פיצוצים עזים.',
        eventId: 2,
    },
    {
        text: 'צה"ל תוקף יעדי טרור בדרום לבנון בתגובה לירי הפצמ"רים',
        lede: 'ארטילריה וחיל האוויר תוקפים בכפר כילא ומרג\'עיון בדרום לבנון.',
        eventId: 2,
    },
    {
        text: 'חיזבאללה שיגר רקטות לעבר צפון ישראל; צה"ל השיב באש',
        lede: 'אזעקות הופעלו בקריית שמונה ובגליל העליון.',
        eventId: 2,
    },
    {
        text: 'מפקדת חיזבאללה בדרום לבנון הושמדה בתקיפה ישראלית',
        lede: 'חיל האוויר תקף מתחם צבאי בבעלבק.',
        eventId: 2,
    },
    // Event 3 – NBA/Sports (includes Deni Avdija)
    {
        text: 'דני אבדיה קלע 20 נקודות בניצחון וושינגטון על בוסטון',
        lede: 'הכנף הישראלי הוביל את הקבוצה עם 8 ריבאונדים ו-5 אסיסטים.',
        eventId: 3,
    },
    {
        text: 'דני אבדיה חתם על הארכת חוזה בוושינגטון ויזארדס',
        lede: 'השחקן הישראלי יישאר בקבוצה לעוד ארבע עונות.',
        eventId: 3,
    },
    {
        text: 'משחק הלילה: לейкרס נגד ווריורס – קרי קרי vs קרי',
        lede: 'המפגש המרתק בין שתי הקבוצות מהחוף המערבי.',
        eventId: 3,
    },
    {
        text: 'לuka דונצ\'יץ\' קלע טריפל-דאבל בניצחון דאלאס',
        lede: 'הסלובני הוביל את המאבריקס עם 35 נקודות, 12 ריבאונדים ו-10 אסיסטים.',
        eventId: 3,
    },
    {
        text: 'פלייאוף ה-NBA: סלטיקס עלו לגמר המזרח',
        lede: 'בוסטון גברה על קליבלנד בסדרה 4-1.',
        eventId: 3,
    },
    // Event 4 – Weather
    {
        text: 'גל חום כבד צפוי בסוף השבוע – טמפרטורות עד 42 מעלות',
        lede: 'משרד הבריאות ממליץ להמעיט בפעילות מחוץ למבנים.',
        eventId: 4,
    },
    {
        text: 'סופת חול תגיע מחר מדרום – visibility נמוכה בכבישים',
        lede: 'המערכת תנוע צפונה ותשפיע על הנגב והמרכז.',
        eventId: 4,
    },
    {
        text: 'התחזית: גשמים חזקים ורוחות ביום ראשון',
        lede: 'מערכת קרה תגיע מאירופה ותביא איתה סופת רעמים.',
        eventId: 4,
    },
    {
        text: 'שיא חום היסטורי נשבר בתל אביב – 44.2 מעלות',
        lede: 'השירות המטאורולוגי מאשר את הרישום מהתחנה במרכז.',
        eventId: 4,
    },
    {
        text: 'הקרה צפויה בלילה – טמפרטורות יורדות מתחת ל-5 מעלות',
        lede: 'משרד החקלאות מזהיר מפני נזק לגידולים.',
        eventId: 4,
    },
    // Event 5 – Crime
    {
        text: 'דוקטור רשע: המדען ממכון ויצמן שרצח את אם בנו ואת אמא שלה',
        lede: 'המשטרה חוקרת את הרצח הכפול שזעזע את העיר רחובות.',
        eventId: 5,
    },
    {
        text: 'זעזוע: חוקר בכיר חשוד ברצח בת זוגו לשעבר ואמה במרכז',
        lede: 'החשוד המרכזי ברצח ברחובות נמלט מהארץ זמן קצר לאחר המעשה.',
        eventId: 5,
    },
    {
        text: 'פשיטה על סוחרי סמים בדרום תל אביב – 12 נעצרו',
        lede: 'היחידה המרכזית לחקירת פשיעה פירקה רשת סחר.',
        eventId: 5,
    },
    {
        text: 'שוד בנק בתל אביב: החשוד נמלט עם מאות אלפי שקלים',
        lede: 'המשטרה מחפשת אחר גבר בשנות ה-30 שנראה במצלמות.',
        eventId: 5,
    },
    {
        text: 'תאונת דרכים קטלנית בכביש 6 – שני הרוגים',
        lede: 'הרכב סטה מהנתיב והתנגש במעקה.',
        eventId: 5,
    },
    // Event 6 – Domestic Politics
    {
        text: 'הכנסת אישרה את תקציב המדינה לשנת 2025',
        lede: 'ההצבעה עברה ברוב של 64 מול 56.',
        eventId: 6,
    },
    {
        text: 'נתניהו: נמשיך במלחמה עד להשגת כל היעדים',
        lede: 'ראש הממשלה נאם בכנסת והדגיש את מחויבות הממשלה.',
        eventId: 6,
    },
    {
        text: 'מפלגת העבודה קוראת להקמת ועדת חקירה ממלכתית',
        lede: 'יו"ר המפלגה: יש לבדוק את אירועי ה-7 באוקטובר.',
        eventId: 6,
    },
    {
        text: 'הממשלה אישרה רפורמה במערכת הבריאות',
        lede: 'התוכנית כוללת הגדלת תקני רופאים ואחיות.',
        eventId: 6,
    },
    {
        text: 'בנט וגנץ חתמו על הסכם איחוד מחדש',
        lede: 'שתי המפלגות יקדמו רשימה משותפת בבחירות.',
        eventId: 6,
    },
    // Event 7 – US Elections
    {
        text: 'טראמפ ניצח בבחירות המקדימות בפנסילבניה',
        lede: 'המועמד הרפובליקני גבר על הייס בהפרש של 15%.',
        eventId: 7,
    },
    {
        text: 'האריס מובילה בסקרים בקליפורניה',
        lede: 'סגנית הנשיא לשעבר מקדימה את טראמפ במדינה הגדולה.',
        eventId: 7,
    },
    {
        text: 'העימות הנשיאותי: טראמפ מול האריס – מי ניצח?',
        lede: 'המומחים חלוקים לגבי הביצועים של שני המועמדים.',
        eventId: 7,
    },
    {
        text: 'הקונגרס האמריקאי אישר חבילת סיוע לישראל',
        lede: 'ההצבעה עברה ברוב דו-מפלגתי רחב.',
        eventId: 7,
    },
    {
        text: 'ביידן הודיע על פרישה מהמרוץ – האריס תירש',
        lede: 'הנשיא אמר כי הגיע הזמן לדור חדש.',
        eventId: 7,
    },
    // Event 8 – Tech
    {
        text: 'OpenAI השיקה את GPT-5 – יכולות חדשות',
        lede: 'המודל החדש מציג שיפורים משמעותיים בהבנה ובריבוי משימות.',
        eventId: 8,
    },
    {
        text: 'אפל מציגה את ה-iPhone 17 עם AI מובנה',
        lede: 'המכשיר החדש כולל שבב Neural Engine משודרג.',
        eventId: 8,
    },
    {
        text: 'סטארטאפ ישראלי גייס 50 מיליון דולר',
        lede: 'החברה מפתחת טכנולוגיית סייבר לאבטחת ענן.',
        eventId: 8,
    },
    {
        text: 'גוגל משחררת עדכון ל-Gemini עם תמיכה בווידאו',
        lede: 'המודל החדש יכול לנתח סרטונים באורך של שעה.',
        eventId: 8,
    },
    {
        text: 'משבר הסייבר: אלפי אתרים הותקפו ברחבי העולם',
        lede: 'ההאקרים ניצלו פרצת אבטחה בתוכנת ניהול תוכן.',
        eventId: 8,
    },
];
function round2(n) {
    return (Math.round(n * 10000) / 100).toFixed(2);
}
async function main() {
    const rawThresholds = process.argv.slice(2).map((s) => parseFloat(s));
    const thresholds = rawThresholds.filter((n) => !Number.isNaN(n) && n > 0 && n <= 1);
    if (thresholds.length === 0) {
        console.log('Usage: npm run test:thresholds 0.85 0.9 0.95 0.975');
        console.log('Provide one or more thresholds (0–1) as CLI arguments.');
        process.exitCode = 1;
        return;
    }
    console.log(`\n🚀 Dynamic Threshold Multi-Evaluator`);
    console.log(`📦 Embedding ${exports.GOLDEN_HEADLINES.length} headlines (MLE-5 Large, 1024-dim)...`);
    const startTime = performance.now();
    const batchInput = exports.GOLDEN_HEADLINES.map((h) => ({ title: h.text, content: h.lede }));
    const rawEmbeddings = await (0, embeddings_1.embedArticleBatch)(batchInput);
    console.log(`✅ Embedding complete in ${(performance.now() - startTime).toFixed(0)}ms\n`);
    const embeddings = rawEmbeddings.map((arr) => new Float32Array(arr));
    const pairs = [];
    const len = exports.GOLDEN_HEADLINES.length;
    for (let i = 0; i < len; i++) {
        for (let j = i + 1; j < len; j++) {
            const score = (0, matcher_1.cosineSimilarityTyped)(embeddings[i], embeddings[j]);
            pairs.push({
                i,
                j,
                score,
                shouldMatch: exports.GOLDEN_HEADLINES[i].eventId === exports.GOLDEN_HEADLINES[j].eventId,
            });
        }
    }
    const totalPositives = pairs.filter((p) => p.shouldMatch).length;
    const totalNegatives = pairs.filter((p) => !p.shouldMatch).length;
    const tableRows = [];
    for (const threshold of thresholds.sort((a, b) => a - b)) {
        let TP = 0, FP = 0, FN = 0;
        for (const p of pairs) {
            if (p.score >= threshold) {
                p.shouldMatch ? TP++ : FP++;
            }
            else {
                p.shouldMatch ? FN++ : null;
            }
        }
        const precision = TP + FP > 0 ? TP / (TP + FP) : 1;
        const recall = totalPositives > 0 ? TP / totalPositives : 0;
        tableRows.push({
            threshold: threshold.toFixed(3),
            TP,
            FP,
            FN,
            precision: round2(precision * 100) + '%',
            recall: round2(recall * 100) + '%',
        });
    }
    console.log('── Accuracy Sweep (thresholds from CLI) ──\n');
    console.table(tableRows);
    // Hairball Proof
    const gazaIdx = exports.GOLDEN_HEADLINES.findIndex((h) => h.eventId === 1);
    const lebanonIdx = exports.GOLDEN_HEADLINES.findIndex((h) => h.eventId === 2);
    const nbaIdx = exports.GOLDEN_HEADLINES.findIndex((h) => h.eventId === 3);
    const weatherIdx = exports.GOLDEN_HEADLINES.findIndex((h) => h.eventId === 4);
    const gazaVsLebanon = gazaIdx >= 0 && lebanonIdx >= 0
        ? (0, matcher_1.cosineSimilarityTyped)(embeddings[gazaIdx], embeddings[lebanonIdx])
        : null;
    const idfVsNba = gazaIdx >= 0 && nbaIdx >= 0
        ? (0, matcher_1.cosineSimilarityTyped)(embeddings[gazaIdx], embeddings[nbaIdx])
        : null;
    const weatherVsIdf = weatherIdx >= 0 && gazaIdx >= 0
        ? (0, matcher_1.cosineSimilarityTyped)(embeddings[weatherIdx], embeddings[gazaIdx])
        : null;
    console.log('\n── Hairball Proof (Hard / Extreme / Random Negatives) ──\n');
    console.log('  "Gaza Strike" vs "Lebanon Strike" (Hard Negative):     ', gazaVsLebanon?.toFixed(4) ?? 'N/A');
    console.log('  "IDF Strike" vs "NBA Score" (Extreme Negative):       ', idfVsNba?.toFixed(4) ?? 'N/A');
    console.log('  "Weather Forecast" vs "IDF Strike" (Random Negative): ', weatherVsIdf?.toFixed(4) ?? 'N/A');
    console.log('');
}
main().catch((err) => {
    console.error('Test run failed:', err);
    process.exitCode = 1;
});
