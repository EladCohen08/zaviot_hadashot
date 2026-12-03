import Link from 'next/link';
import { BLINDSPOT_MIN_RATED, BLINDSPOT_SHARE } from '@/lib/lean';
import { OFF_TOPIC_BELOW } from '@/lib/view';
import baseline from '../../../../pipeline/src/zaviot_pipeline/evaluation/data/baseline.json';

export const metadata = {
  title: 'איך זה עובד',
  description: 'איך זוויות חדשות מקבצת כתבות לסיפורים, איך מסווגים מקורות, ומה הדיוק שנמדד.',
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
const f2 = (x: number) => x.toFixed(2);

export default function MethodologyPage() {
  const windows = Object.values(baseline.windows);
  const articles = windows.reduce((n, w) => n + w.n_articles, 0);
  const held = windows.filter((w) => w.split === 'test');
  const all = baseline.mean.test; // windows the grouping model never trained on
  const quiet = baseline.windows.G3;
  const war = baseline.windows.G5;
  const s = baseline.settings;
  return (
    <div className="wrap">
      <header className="page-head">
        <div className="kicker">
          <b>שקיפות</b>
        </div>
        <h1 className="h-xl">איך זה עובד</h1>
        <p className="lede">
          זוויות חדשות אוספת כותרות מכלי התקשורת בישראל, מקבצת כתבות על אותו אירוע לסיפור אחד, ומראה מי סיקר
          אותו, מאיזה צד של המפה, ואיך כל צד ניסח אותו. הנה כל ההחלטות, והמספרים שמאחוריהן.
        </p>
      </header>
      <div className="two">
        <article className="prose">
          <div className="stat-grid">
            <div className="stat">
              <div className="v num">{f2(all.pair_f1)}</div>
              <div className="k">דיוק הקיבוץ (F1 זוגי)</div>
            </div>
            <div className="stat">
              <div className="v num">{f2(all.bcubed_f1)}</div>
              <div className="k">ציון לכל כתבה (B³ F1)</div>
            </div>
            <div className="stat">
              <div className="v num">{windows.length}</div>
              <div className="k">חלונות זמן בסט הבדיקה</div>
            </div>
            <div className="stat">
              <div className="v num">{articles}</div>
              <div className="k">כתבות בסט הבדיקה</div>
            </div>
          </div>

          <h2 id="grouping">1. איך כתבות הופכות לסיפור</h2>
          <ol>
            <li>כל כותרת הופכת לווקטור משמעות בעזרת המודל הרב־לשוני bge-m3, שרץ אצלנו על מעבד רגיל.</li>
            <li>
              לכל כתבה אנחנו מוצאים את {s.neighbours} הכתבות הקרובות אליה ביותר מ־{s.window_hours} השעות
              האחרונות: לפי משמעות הכותרת, ולפי מילים משותפות בכותרת ובפסקת הפתיחה.
            </li>
            <li>
              לכל זוג כזה, מודל קטן מעריך את הסיכוי ששתי הכתבות מספרות על אותו אירוע: לפי דמיון הכותרות, מילים
              משותפות, מספרים משותפים או סותרים, הפרש הזמנים, והאם זה אותו כלי תקשורת. המודל אומן על שלושה
              מששת החלונות שתויגו (למטה); שלושת האחרים נשמרו בצד, ועליהם מדווחות התוצאות.
            </li>
            <li>
              הכתבות מתקבצות בהדרגה: שתי קבוצות מתאחדות כל עוד הסיכוי הממוצע על פני כל הזוגות ביניהן הוא לפחות{' '}
              <code>{s.tau}</code>. כל ריצה מקבצת מחדש את כל החלון, כך שכתבה יכולה לעבור לסיפור שמתאים לה יותר
              כשמגיע עוד דיווח.
            </li>
            <li>
              כתבה שהכותרת שלה רחוקה משאר הסיפור (דמיון נמוך מ־<code>{OFF_TOPIC_BELOW}</code>) מסומנת ״פחות
              קשור״ ומוצגת בדהייה, כדי שיהיה ברור איפה הקיבוץ פחות בטוח.
            </li>
            <li>סיפור מוצג רק אם לפחות שני מקורות שונים סיקרו אותו.</li>
          </ol>

          <h2 id="accuracy">2. כמה זה מדויק</h2>
          <p>
            בדקנו את הקיבוץ על {windows.length} חלונות אמיתיים של כתבות ({articles} כתבות), מסופי שבוע שקטים
            ועד יום פרוץ המלחמה. כל חלון חולק לסיפורים פעמיים, בנפרד, על ידי שני מודלי AI ממשפחות שונות לפי
            מדריך תיוג כתוב; כל מחלוקת ביניהם הוכרעה לפי הכללים, ומדגם של זוגות נבדק שוב בעיוורון. המדד הראשי
            הוא F1 זוגי: מבין זוגות הכתבות שהמודל איחד, כמה באמת שייכים לאותו סיפור, ומבין הזוגות ששייכים
            לאותו סיפור, כמה המודל איחד; F1 משלב את שני החלקים, מ־0 עד 1. התוצאה הממוצעת על {held.length}{' '}
            החלונות שהמודל לא ראה באימון: <b className="num">{f2(all.pair_f1)}</b> (ביום חול עמוס{' '}
            {f2(quiet.pair_f1)}, ביום מלחמה {f2(war.pair_f1)}).
          </p>
          <p>
            הטעות העיקרית היא סיפורים שנשארים מפוצלים: {pct(all.pair_precision)} מהאיחודים נכונים, אבל רק{' '}
            {pct(all.pair_recall)} מהזוגות ששייכים לאותו סיפור מאוחדים. ביום מלחמה, כשהרבה כתבות מתארות את
            אותו אירוע מזוויות שונות, הפיצול גדול במיוחד. ביום פרוץ המלחמה גם שני המתייגים הסכימו הרבה פחות
            מבשאר הימים.
          </p>
          <p>
            הבדיקה רצה בכל שינוי בקוד הקיבוץ, ושינוי שמוריד את הציון ביותר מ־2 נקודות מכשיל אותה. המספרים
            בעמוד הזה נקראים ישירות מקובץ התוצאות של הבדיקה.
          </p>

          <h2 id="lean">3. איך מסווגים מקורות</h2>
          <p>
            כל כלי תקשורת מקבל מיקום על סקאלה של חמש דרגות, משמאל לימין, לפי הקהל שלו ולפי מקורות ציבוריים
            (סקרי המכון הישראלי לדמוקרטיה, מחקרי תקשורת). בפס הסיקור ובשלוש העמודות, מרכז־שמאל נספר עם השמאל
            ומרכז־ימין עם הימין. מגזר (חרדי, דתי־לאומי, כלכלי) מוצג בנפרד, כי הוא לא נקודה על הקו.
          </p>
          <p>
            הסיווג הוא החלטה עריכתית, לא עובדה. הרשימה המלאה, עם הבעלות של כל כלי, נמצאת ב
            <Link href="/sources">עמוד המקורות</Link>. בכוונה אין כאן ציון ״אמינות״ למקורות.
          </p>
          <p>
            בפס הסיקור, השמאל תמיד בצד שמאל והימין בצד ימין, גם בעברית. הצבעים (טורקיז, אפור, חרדל) נבחרו כדי
            לא להיראות כמו צבעי מפלגות.
          </p>

          <h2 id="blindspot">4. נקודה עיוורת</h2>
          <p>
            סיפור הוא נקודה עיוורת כשלפחות {BLINDSPOT_MIN_RATED} מקורות מסווגים סיקרו אותו, ו־
            {Math.round(BLINDSPOT_SHARE * 100)}% ומעלה מהם באים מאותו צד. כלומר, קוראים של הצד השני כנראה לא
            שמעו עליו.
          </p>

          <h2 id="summary">5. הסיכום וההשוואה</h2>
          <p>
            כשלסיפור יש סיכום, הוא מוצג כמשפטים קצרים, וליד כל משפט מופיעים המקורות שעליהם הוא נשען. מתחתיו
            מתואר איך כל צד ממסגר את האירוע. סיכומים עוד לא נכתבים אוטומטית, ולכן רוב הסיפורים מוצגים בינתיים
            בלי סיכום, רק עם הכותרות של כל צד.
          </p>

          <h2 id="freshness">6. כמה זה עדכני</h2>
          <p>
            העמודים נשמרים במטמון ונבנים מחדש כל כמה דקות (המבזקים כל שתי דקות), כך שכתבות חדשות מופיעות זמן
            קצר אחרי שנאספו. מתי האיסוף רץ לאחרונה ומה הוא עשה מופיע ב<Link href="/status">עמוד הסטטוס</Link>.
          </p>
        </article>
        <aside className="side">
          <section>
            <div className="sec-title">בקיצור</div>
            <ul className="prose small">
              <li>מודל: bge-m3, על מעבד</li>
              <li>
                סף איחוד: <span className="num">{s.tau}</span> (סיכוי ממוצע)
              </li>
              <li>
                חלון זמן: <span className="num">{s.window_hours}</span> שעות
              </li>
              <li>
                נקודה עיוורת: <span className="num">≥{Math.round(BLINDSPOT_SHARE * 100)}%</span> מצד אחד
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
