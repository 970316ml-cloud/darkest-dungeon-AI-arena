import fs from 'node:fs';
import {decodeDson} from './dson.mjs';
console.log(JSON.stringify(decodeDson(fs.readFileSync(process.argv[2])),null,2));
