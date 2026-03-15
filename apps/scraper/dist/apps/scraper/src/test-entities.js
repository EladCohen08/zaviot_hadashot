"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const entity_extractor_1 = require("./lib/ai/entity-extractor");
console.log('Beirut only:', (0, entity_extractor_1.extractEntities)('תקיפות בביירות'));
console.log('Iran only:', (0, entity_extractor_1.extractEntities)('מטרות באיראן'));
console.log('Full Beirut:', (0, entity_extractor_1.extractEntities)('צה"ל החל בגל תקיפות בביירות'));
