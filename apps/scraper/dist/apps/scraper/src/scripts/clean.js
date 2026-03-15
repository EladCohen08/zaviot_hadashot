"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const src_1 = require("../../../../packages/db/src");
const logger_1 = require("../lib/logger");
async function main() {
    try {
        const deleted = await src_1.prisma.article.deleteMany({});
        logger_1.logger.info({ count: deleted.count }, 'Deleted articles from database');
    }
    catch (err) {
        logger_1.logger.error({ err }, 'Failed to clean articles');
        process.exitCode = 1;
    }
    finally {
        await src_1.prisma.$disconnect();
    }
}
main().catch((err) => {
    logger_1.logger.error({ err }, 'Fatal error in clean script');
    process.exitCode = 1;
});
