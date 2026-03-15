"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.HEADLINES = void 0;
/**
 * Graph accuracy validator & Louvain cluster tester.
 * Optimized for MLE-5 Large (1024-dim) Native Batching.
 */
require("dotenv/config");
const graphology_1 = require("graphology");
const graphology_communities_louvain_1 = __importDefault(require("graphology-communities-louvain"));
const matcher_1 = require("../lib/ai/matcher");
const embeddings_1 = require("../lib/ai/embeddings");
const THRESHOLD = 0.90;
exports.HEADLINES = [
    // Event 1 – Iran Missile Attack
    { text: 'הירי מאיראן יורט: מיליוני ישראלים נכנסו למרחב המוגן', lede: 'אזעקות הופעלו בכל רחבי הארץ בעקבות שיגור מאות טילים בליסטיים מאיראן.', eventId: 1 },
    { text: 'פיקוד העורף: ניתן לצאת מהמרחב המוגן בכל הארץ, התקפת הטילים הסתיימה', lede: 'לאחר גל היירוטים של מערכות חץ וקלע דוד, הוסרו ההנחיות.', eventId: 1 },
    { text: 'מערכות ההגנה יירטו בהצלחה את מאות הטילים ששוגרו מטהרן למרכז', lede: 'צה"ל מאשר כי רוב מוחלט של הטילים הבליסטיים יורט מחוץ לאטמוספירה.', eventId: 1 },
    // Event 2 – IDF strikes in Lebanon
    { text: 'צה"ל: בין מפקדות חיזבאללה שהותקפו, גם כזו ששימשה את משמרות המהפכה', lede: 'חיל האוויר השלים גל תקיפות בדאחייה בביירות נגד תשתיות טרור.', eventId: 2 },
    { text: 'הפצצות כבדות בביירות: הדאחייה ננטשה לאחר תקיפות חיל האוויר', lede: 'עשן כבד מיתמר מעל בירת לבנון לאחר סדרת פיצוצים עזים.', eventId: 2 },
    { text: 'צה"ל תוקף יעדי טרור בדרום לבנון בתגובה לירי הפצמ"רים', lede: 'ארטילריה וחיל האוויר תוקפים בכפר כילא ומרג\'עיון בדרום לבנון.', eventId: 2 },
    // Event 3 – Real Estate
    { text: 'הזינוק למרחב המוגן: הקפיצה במחירי הדירות עם ממ"ד', lede: 'בעקבות המלחמה, ישראלים מסרבים לשכור דירות ללא מרחב מוגן תקני.', eventId: 3 },
    { text: 'כמה עולה להסב חדר בדירה לממ"ד תקני? המדריך המלא', lede: 'קבלנים מדווחים על עלייה של מאות אחוזים בביקוש לשיפוץ מיגון.', eventId: 3 },
    // Event 4 – Flights
    { text: 'משרד התחבורה: חברת פליי דובאי תשיב את הישראלים שנתקעו באמירויות', lede: 'רכבת אווירית מאיחוד האמירויות תחל לפעול הלילה להשבת הנוסעים.', eventId: 4 },
    { text: 'חברות התעופה הזרות משהות את הטיסות לישראל וממנה', lede: 'גל ביטולים בנתב"ג בעקבות המתיחות הביטחונית מול איראן.', eventId: 4 },
    // Event 7 – IDF in Gaza
    { text: 'הקשב באיראן, וחמאס מנצל זאת: התחבולות של צה"ל בעזה', lede: 'כוחות אוגדה 162 ממשיכים לתמרן במרחב רפיח וג\'באליה.', eventId: 7 },
    { text: 'צה"ל מעמיק את הפעולה הקרקעית נגד יעדי חמאס ברצועת עזה', lede: 'לוחמי חטיבת גבעתי השמידו מנהרות טרור במרכז רצועת עזה.', eventId: 7 },
    { text: 'תקיפה ישראלית נגד מפקדות מחבלים ברצועת עזה הלילה', lede: 'חיל האוויר תקף מתחם פיקוד ושליטה של חמאס בתוך בית ספר בדיר אל בלח.', eventId: 7 },
    // Event 10 - Crime
    { text: 'דוקטור רשע: המדען ממכון ויצמן שרצח את אם בנו ואת אמא שלה', lede: 'המשטרה חוקרת את הרצח הכפול שזעזע את העיר רחובות.', eventId: 10 },
    { text: 'זעזוע: חוקר בכיר חשוד ברצח בת זוגו לשעבר ואמה במרכז', lede: 'החשוד המרכזי ברצח ברחובות נמלט מהארץ זמן קצר לאחר המעשה.', eventId: 10 }
];
async function main() {
    console.log('\n🚀 Starting Clean Validation Run...');
    console.log(`📦 Batch-vectorizing ${exports.HEADLINES.length} articles using MLE-5 Large (1024-dim)...`);
    const startTime = performance.now();
    const batchData = exports.HEADLINES.map(h => ({ title: h.text, content: h.lede }));
    const batchEmbs = await (0, embeddings_1.embedArticleBatch)(batchData);
    console.log(`✅ Embedding complete in ${(performance.now() - startTime).toFixed(0)}ms.\n`);
    const nodes = exports.HEADLINES.map((h, i) => ({
        nodeKey: `article:${i}`,
        title: h.text,
        eventId: h.eventId,
        embedding: new Float32Array(batchEmbs[i]),
    }));
    const graph = new graphology_1.UndirectedGraph();
    nodes.forEach(n => graph.addNode(n.nodeKey, { title: n.title, eventId: n.eventId }));
    let edgeCount = 0;
    // Build Upper-Triangular Matrix
    for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
            // Dynamic dimension length prevents math truncation bugs
            const score = (0, matcher_1.cosineSimilarityTyped)(nodes[i].embedding, nodes[j].embedding);
            if (score >= THRESHOLD) {
                graph.addEdge(nodes[i].nodeKey, nodes[j].nodeKey, { weight: score });
                edgeCount++;
            }
        }
    }
    const communities = (0, graphology_communities_louvain_1.default)(graph, { getEdgeWeight: 'weight', resolution: 1.0 });
    const byCommunity = new Map();
    for (const node of nodes) {
        const cid = communities[node.nodeKey] ?? -1;
        if (!byCommunity.has(cid))
            byCommunity.set(cid, []);
        byCommunity.get(cid).push(node.title);
    }
    const sorted = Array.from(byCommunity.entries()).sort((a, b) => a[0] - b[0]);
    const gazaIdx = exports.HEADLINES.findIndex(h => h.eventId === 7);
    const lebanonIdx = exports.HEADLINES.findIndex(h => h.eventId === 2);
    const gazaVsLebanonSimilarity = (gazaIdx >= 0 && lebanonIdx >= 0)
        ? (0, matcher_1.cosineSimilarityTyped)(nodes[gazaIdx].embedding, nodes[lebanonIdx].embedding)
        : null;
    console.log('── Graph Accuracy Summary ──\n');
    console.table([
        { Metric: 'Threshold', Value: THRESHOLD.toFixed(2) },
        { Metric: 'Nodes', Value: graph.order },
        { Metric: 'Edges (above threshold)', Value: edgeCount },
        { Metric: 'Distinct clusters', Value: byCommunity.size },
        { Metric: 'Gaza vs Lebanon similarity', Value: gazaVsLebanonSimilarity?.toFixed(4) || 'N/A' },
    ]);
    console.log('\n── Louvain communities (headlines per community) ──\n');
    for (const [communityId, headlines] of sorted) {
        console.log(`Community ${communityId}:`);
        headlines.forEach(t => console.log(`  • ${t}`));
        console.log('');
    }
}
main().catch(err => {
    console.error('Test failed:', err);
    process.exitCode = 1;
});
