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
  const w1 = baseline.windows.W1;
  const w2 = baseline.windows.W2;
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
              <div className="v num">{f2(baseline.mean.pair_f1)}</div>
              <div className="k">דיוק הקיבוץ (F1 זוגי)</div>
            </div>
            <div className="stat">
              <div className="v num">{f2(baseline.mean.bcubed_f1)}</div>
              <div className="k">ציון לכל כתבה (B³ F1)</div>
            </div>
            <div className="stat">
              <div className="v num">{f2(baseline.pairs.auc)}</div>
              <div className="k">AUC על {baseline.pairs.n} זוגות שתויגו ביד</div>
            </div>
            <div className="stat">
              <div className="v num">{w1.n_articles + w2.n_articles}</div>
              <div className="k">כותרות בסט הבדיקה</div>
            </div>
          </div>

          <h2 id="grouping">1. איך כתבות הופכות לסיפור</h2>
          <ol>
            <li>
              כל כותרת הופכת לווקטור משמעות בעזרת המודל הרב־לשוני bge-m3, שרץ אצלנו על מעבד רגיל. הסף כויל על
              כותרות בלבד, ולכן רק הכותרת נכנסת.
            </li>
            <li>
              כתבה חדשה מצטרפת לסיפור הקרוב אליה ביותר מבין הסיפורים שהיו פעילים ב־{baseline.window_hours}{' '}
              השעות האחרונות, אם הדמיון למרכז הסיפור הוא לפחות <code>{baseline.threshold}</code>. אחרת היא
              פותחת סיפור חדש.
            </li>
            <li>
              כתבה שהצטרפה בדמיון נמוך מ־<code>{OFF_TOPIC_BELOW}</code> מסומנת ״פחות קשור״ ומוצגת בדהייה, כדי
              שיהיה ברור איפה המודל פחות בטוח.
            </li>
            <li>סיפור מוצג רק אם לפחות שני מקורות שונים סיקרו אותו.</li>
          </ol>

          <h2 id="accuracy">2. כמה זה מדויק</h2>
          <p>
            בדקנו את הקיבוץ על שני חלונות אמיתיים של כותרות ({w1.n_articles} ו־{w2.n_articles} כותרות). סוכן
            AI חילק אותם לסיפורים, מתוך קבוצות מועמדות שהכינו שני מודלים, ולכן ייתכן שחסרים בהם איחודים ששני
            המודלים פספסו. המדד הראשי הוא F1 זוגי: בכל זוג כתבות ששייכות לאותו סיפור, או שהמודל איחד, נבדק אם
            המודל צדק. התוצאה:{' '}
            <b className="num">
              {f2(w1.pair_f1)} ו־{f2(w2.pair_f1)}
            </b>
            , לעומת 0.27 במערכת הקודמת.
          </p>
          <p>
            השגיאות שונות בין החלונות. ביום רגיל (חלון 1), {pct(w1.pair_precision)} מהאיחודים נכונים, והטעות
            העיקרית היא סיפורים שנשארו מפוצלים. ביום מלחמה עמוס (חלון 2) רק {pct(w2.pair_precision)} מהאיחודים
            נכונים: כשהרבה כתבות עוסקות באותו נושא, המודל מאחד יותר מדי. בנוסף, אלעד תייג ביד{' '}
            {baseline.pairs.n} זוגות כותרות (אותו סיפור או לא), והמודל מפריד ביניהם ב־AUC של{' '}
            {f2(baseline.pairs.auc)}.
          </p>
          <p>
            הבדיקה רצה בכל שינוי בקוד הקיבוץ, ושינוי שמוריד את הציון ביותר מ־2 נקודות נחסם. המספרים בעמוד הזה
            נקראים ישירות מקובץ התוצאות של הבדיקה.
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
                סף איחוד: <span className="num">{baseline.threshold}</span>
              </li>
              <li>
                חלון זמן: <span className="num">{baseline.window_hours}</span> שעות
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
