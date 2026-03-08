import 'dotenv/config';
import * as path from 'path';
const dbPath = path.resolve(__dirname, '../../../../../packages/db/src');
const { prisma } = require(dbPath);

async function main() {
  const titlesToReset = [
    "ויסלה קרקוב החרימה משחק בפולין במחאה על איסור כניסת אוהדיה",
    "\"אחד הרגעים המפחידים בחיי\": דרמת ענק בטיסה בגלל הודעת טקסט",
    "הזדמנות ההשקעה באג\"ח שמוצתה בתוך שבוע – וזו שעדיין לא",
    "\"האמא אמרה 'הוא דיסלקטי ולא יוכל לעלות לתורה' – אבל הוא הפתיע בענק\"",
    "שתיקה רועמת: כשפיפ\"א בוחרת בכסף על פני כדורגל הנשים",
    "בקאלי: \"ארד לא כדורגלן, לא צריך אותו\"",
    "בדרך לליגת המשנה? ההתרסקות של טוטנהאם ממש לא החלה העונה"
  ];

  await prisma.article.updateMany({
    where: { title: { in: titlesToReset } },
    data: { story_id: null, is_gold: false }
  });

  console.log("🧹 Strict purge complete. Only identical events remain in Gold.");
}
main().finally(() => prisma.$disconnect());
