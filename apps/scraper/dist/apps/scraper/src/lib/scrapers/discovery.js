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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchFromSitemap = fetchFromSitemap;
exports.fetchFromHomepage = fetchFromHomepage;
const node_fetch_1 = __importDefault(require("node-fetch"));
const cheerio = __importStar(require("cheerio"));
const logger_1 = require("../logger");
const url_rules_1 = require("./url-rules");
async function fetchFromSitemap(xmlUrl) {
    try {
        const res = await (0, node_fetch_1.default)(xmlUrl);
        if (!res.ok) {
            logger_1.logger.warn({ xmlUrl, status: res.status }, 'Failed to fetch sitemap');
            return [];
        }
        const xml = await res.text();
        // Very simple sitemap parsing: extract all <loc>...</loc> values
        const urls = [];
        const locRegex = /<loc>(.*?)<\/loc>/g;
        let match;
        while ((match = locRegex.exec(xml)) !== null) {
            const url = match[1].trim();
            if (url) {
                urls.push(url);
            }
        }
        const unique = Array.from(new Set(urls));
        const allowed = (0, url_rules_1.filterAllowedUrls)(unique);
        logger_1.logger.info({ xmlUrl, discovered: unique.length, afterHeuristic: allowed.length }, 'Discovered URLs from sitemap');
        return allowed;
    }
    catch (err) {
        logger_1.logger.error({ err, xmlUrl }, 'Error while processing sitemap');
        return [];
    }
}
async function fetchFromHomepage(htmlUrl, regexPattern) {
    try {
        const res = await (0, node_fetch_1.default)(htmlUrl);
        if (!res.ok) {
            logger_1.logger.warn({ htmlUrl, status: res.status }, 'Failed to fetch homepage');
            return [];
        }
        const html = await res.text();
        const $ = cheerio.load(html);
        const pattern = new RegExp(regexPattern);
        const urls = new Set();
        $('a[href]').each((_, el) => {
            const href = $(el).attr('href');
            if (!href)
                return;
            const absoluteUrl = new URL(href, htmlUrl).href;
            if (pattern.test(absoluteUrl)) {
                urls.add(absoluteUrl);
            }
        });
        const absoluteUrls = Array.from(urls);
        const allowed = (0, url_rules_1.filterAllowedUrls)(absoluteUrls);
        logger_1.logger.info({ htmlUrl, discovered: absoluteUrls.length, afterHeuristic: allowed.length }, 'Discovered URLs from homepage');
        return allowed;
    }
    catch (err) {
        logger_1.logger.error({ err, htmlUrl }, 'Error while processing homepage');
        return [];
    }
}
