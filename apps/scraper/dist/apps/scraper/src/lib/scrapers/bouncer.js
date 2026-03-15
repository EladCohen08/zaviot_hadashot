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
exports.shouldProcessArticle = shouldProcessArticle;
const cheerio = __importStar(require("cheerio"));
const MAX_AGE_HOURS = 24;
/**
 * Metadata bouncer: decides if HTML is a valid recent article using
 * JSON-LD (NewsArticle/Article) and Open Graph (og:type, article:published_time).
 * Returns false if not an article, date is missing, or date is older than 24 hours.
 */
function shouldProcessArticle(html) {
    const $ = cheerio.load(html);
    let isArticle = false;
    let publishedAt;
    // 1. JSON-LD: look for @type "NewsArticle" or "Article" and datePublished
    $('script[type="application/ld+json"]').each((_, el) => {
        const text = $(el).html();
        if (!text)
            return;
        try {
            const data = JSON.parse(text);
            const items = Array.isArray(data)
                ? data
                : data && typeof data === 'object' && Array.isArray(data['@graph'])
                    ? data['@graph']
                    : [data];
            for (const item of items) {
                const type = item && typeof item === 'object' && item['@type'];
                if (type === 'NewsArticle' || type === 'Article') {
                    isArticle = true;
                    const dateStr = item.datePublished;
                    if (dateStr) {
                        const d = new Date(dateStr);
                        if (!Number.isNaN(d.getTime()))
                            publishedAt = d;
                    }
                }
            }
        }
        catch {
            // ignore invalid JSON
        }
    });
    // 2. Open Graph: og:type "article" and article:published_time
    $('meta[property="og:type"]').each((_, el) => {
        const content = $(el).attr('content')?.toLowerCase();
        if (content === 'article')
            isArticle = true;
    });
    $('meta[property="article:published_time"]').each((_, el) => {
        const content = $(el).attr('content');
        if (content) {
            const d = new Date(content);
            if (!Number.isNaN(d.getTime()))
                publishedAt = publishedAt ?? d;
        }
    });
    if (!isArticle || !publishedAt) {
        return { isValid: false };
    }
    const cutoff = new Date(Date.now() - MAX_AGE_HOURS * 60 * 60 * 1000);
    if (publishedAt < cutoff) {
        return { isValid: false };
    }
    return { isValid: true, publishedAt };
}
