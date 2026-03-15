"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const graph_cluster_1 = require("./lib/ai/graph-cluster");
const src_1 = require("../../../packages/db/src");
const logger_1 = require("./lib/logger");
async function main() {
    try {
        await (0, graph_cluster_1.runGraphClustering)();
    }
    catch (err) {
        logger_1.logger.error({ err }, 'Fatal error in graph clustering');
        process.exitCode = 1;
    }
    finally {
        await src_1.prisma.$disconnect();
        process.exit(process.exitCode ?? 0);
    }
}
main();
