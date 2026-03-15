"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
const logger_1 = require("../lib/logger");
async function main() {
    try {
        // Clean up any legacy fallback source so we only use explicit sources per outlet
        await src_1.prisma.source.deleteMany({
            where: { name: 'Fallback Homepage Source' }
        });
        const ynet = await src_1.prisma.source.upsert({
            where: { name: 'Ynet' },
            update: {
                homepage_url: 'https://www.ynet.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.ynet.co.il/home/0,7340,L-8,00.html',
                // Any Ynet URL that contains "/article/" is considered an article
                article_url_pattern: '/article/'
            },
            create: {
                name: 'Ynet',
                homepage_url: 'https://www.ynet.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.ynet.co.il/home/0,7340,L-8,00.html',
                article_url_pattern: '/article/'
            }
        });
        const haaretz = await src_1.prisma.source.upsert({
            where: { name: 'Haaretz' },
            update: {
                homepage_url: 'https://www.haaretz.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.haaretz.co.il',
                // Strictly target article pages with date + ty-article segment
                // Example: https://www.haaretz.co.il/news/politics/2026-02-26/ty-article/.premium/0000019c-....
                article_url_pattern: '^https?://(www\\.)?haaretz\\.co\\.il/.+/\\d{4}-\\d{2}-\\d{2}/ty-article.*'
            },
            create: {
                name: 'Haaretz',
                homepage_url: 'https://www.haaretz.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.haaretz.co.il',
                article_url_pattern: '^https?://(www\\.)?haaretz\\.co\\.il/.+/\\d{4}-\\d{2}-\\d{2}/ty-article.*'
            }
        });
        const n12 = await src_1.prisma.source.upsert({
            where: { name: 'N12' },
            update: {
                homepage_url: 'https://www.mako.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.mako.co.il/news',
                article_url_pattern: '^https?://(www\\.)?mako\\.co\\.il/news.+/Article-.+'
            },
            create: {
                name: 'N12',
                homepage_url: 'https://www.mako.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.mako.co.il/news',
                article_url_pattern: '^https?://(www\\.)?mako\\.co\\.il/news.+/Article-.+'
            }
        });
        const channel14 = await src_1.prisma.source.upsert({
            where: { name: 'Channel 14' },
            update: {
                homepage_url: 'https://www.now14.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.now14.co.il',
                article_url_pattern: '^https?://(www\\.)?now14\\.co\\.il/.+'
            },
            create: {
                name: 'Channel 14',
                homepage_url: 'https://www.now14.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.now14.co.il',
                article_url_pattern: '^https?://(www\\.)?now14\\.co\\.il/.+'
            }
        });
        const kan11 = await src_1.prisma.source.upsert({
            where: { name: 'Kan 11' },
            update: {
                homepage_url: 'https://www.kan.org.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.kan.org.il',
                article_url_pattern: '^https?://(www\\.)?kan\\.org\\.il/.+'
            },
            create: {
                name: 'Kan 11',
                homepage_url: 'https://www.kan.org.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.kan.org.il',
                article_url_pattern: '^https?://(www\\.)?kan\\.org\\.il/.+'
            }
        });
        const israelHayom = await src_1.prisma.source.upsert({
            where: { name: 'Israel Hayom' },
            update: {
                homepage_url: 'https://www.israelhayom.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.israelhayom.co.il',
                article_url_pattern: '^https?://(www\\.)?israelhayom\\.co\\.il/.+'
            },
            create: {
                name: 'Israel Hayom',
                homepage_url: 'https://www.israelhayom.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.israelhayom.co.il',
                article_url_pattern: '^https?://(www\\.)?israelhayom\\.co\\.il/.+'
            }
        });
        const walla = await src_1.prisma.source.upsert({
            where: { name: 'Walla' },
            update: {
                homepage_url: 'https://www.walla.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.walla.co.il',
                article_url_pattern: '^https?://(news\\.)?walla\\.co\\.il/.+'
            },
            create: {
                name: 'Walla',
                homepage_url: 'https://www.walla.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.walla.co.il',
                article_url_pattern: '^https?://(news\\.)?walla\\.co\\.il/.+'
            }
        });
        const maariv = await src_1.prisma.source.upsert({
            where: { name: 'Maariv' },
            update: {
                homepage_url: 'https://www.maariv.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.maariv.co.il',
                article_url_pattern: '^https?://(www\\.)?maariv\\.co\\.il/.+'
            },
            create: {
                name: 'Maariv',
                homepage_url: 'https://www.maariv.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.maariv.co.il',
                article_url_pattern: '^https?://(www\\.)?maariv\\.co\\.il/.+'
            }
        });
        const makorRishon = await src_1.prisma.source.upsert({
            where: { name: 'Makor Rishon' },
            update: {
                homepage_url: 'https://www.makorrishon.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.makorrishon.co.il',
                article_url_pattern: '^https?://(www\\.)?makorrishon\\.co\\.il/.+'
            },
            create: {
                name: 'Makor Rishon',
                homepage_url: 'https://www.makorrishon.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.makorrishon.co.il',
                article_url_pattern: '^https?://(www\\.)?makorrishon\\.co\\.il/.+'
            }
        });
        const globes = await src_1.prisma.source.upsert({
            where: { name: 'Globes' },
            update: {
                homepage_url: 'https://www.globes.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.globes.co.il',
                article_url_pattern: '^https?://(www\\.)?globes\\.co\\.il/news/.+'
            },
            create: {
                name: 'Globes',
                homepage_url: 'https://www.globes.co.il',
                discovery_method: src_1.DiscoveryMethod.CRAWL,
                discovery_url: 'https://www.globes.co.il',
                article_url_pattern: '^https?://(www\\.)?globes\\.co\\.il/news/.+'
            }
        });
        const googleNews = await src_1.prisma.source.upsert({
            where: { name: 'Google News' },
            update: {
                homepage_url: 'https://news.google.com',
                discovery_method: src_1.DiscoveryMethod.GOOGLE_NEWS_RSS,
                discovery_url: 'https://news.google.com/rss?hl=iw&gl=IL&ceid=IL:iw',
                article_url_pattern: '^https?://news\\.google\\.com/rss/articles/.+'
            },
            create: {
                name: 'Google News',
                homepage_url: 'https://news.google.com',
                discovery_method: src_1.DiscoveryMethod.GOOGLE_NEWS_RSS,
                discovery_url: 'https://news.google.com/rss?hl=iw&gl=IL&ceid=IL:iw',
                article_url_pattern: '^https?://news\\.google\\.com/rss/articles/.+'
            }
        });
        logger_1.logger.info({
            ynetId: ynet.id,
            haaretzId: haaretz.id,
            n12Id: n12.id,
            channel14Id: channel14.id,
            kan11Id: kan11.id,
            israelHayomId: israelHayom.id,
            wallaId: walla.id,
            maarivId: maariv.id,
            makorRishonId: makorRishon.id,
            globesId: globes.id,
            googleNewsId: googleNews.id
        }, 'Seeded sources');
    }
    catch (err) {
        logger_1.logger.error({ err }, 'Failed to seed sources');
        process.exitCode = 1;
    }
    finally {
        await src_1.prisma.$disconnect();
    }
}
main().catch((err) => {
    logger_1.logger.error({ err }, 'Unhandled error in seedSources');
    process.exitCode = 1;
});
