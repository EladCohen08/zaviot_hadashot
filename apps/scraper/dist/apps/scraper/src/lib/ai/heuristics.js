"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyHeuristics = applyHeuristics;
const cluster_config_1 = require("./cluster-config");
const TRASH_REGEX = /הורוסקופ|מזל\s+(טלה|שור|תאומים|סרטן|אריה|בתולה|מאזניים|עקרב|קשת|גדי|דלי|דגים)|הגרלת\s+הלוטו|טוטו.*תוצאות|מזג\s+האוויר\s+ל|Investing\.com|פרשת\s+השבוע/;
const MS_PER_HOUR = 3600000;
function applyHeuristics(score, titleA, titleB, publishedAtA, publishedAtB) {
    if (TRASH_REGEX.test(titleA) || TRASH_REGEX.test(titleB))
        return 0;
    const hoursApart = Math.abs(publishedAtA.getTime() - publishedAtB.getTime()) / MS_PER_HOUR;
    const t = Math.min(1, hoursApart / cluster_config_1.STORY_LOOKBACK_HOURS);
    const required = cluster_config_1.BASE_THRESHOLD + t * (cluster_config_1.MAX_THRESHOLD - cluster_config_1.BASE_THRESHOLD);
    return score >= required ? score : 0;
}
