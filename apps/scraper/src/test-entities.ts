import {extractEntities, hasLocationConflict} from './lib/ai/entity-extractor';
console.log('Beirut only:', extractEntities('תקיפות בביירות'));
console.log('Iran only:', extractEntities('מטרות באיראן'));
console.log('Full Beirut:', extractEntities('צה"ל החל בגל תקיפות בביירות'));
