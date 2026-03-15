"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const path = __importStar(require("path"));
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
