/** Writes the sample tables in samples/. Run it again after changing made-up.ts. */
import { writeFileSync } from 'node:fs';
import { writeCsv } from '../src/data/csv.ts';
import { BIKE_HEADER, PRICE_HEADER, bikeHires, shopPrices } from './made-up.ts';

const folder = new URL('../samples/', import.meta.url);
writeFileSync(new URL('bike-hire.csv', folder), writeCsv([BIKE_HEADER, ...bikeHires(2400)]));
writeFileSync(new URL('shop-prices.csv', folder), writeCsv([PRICE_HEADER, ...shopPrices()]));
console.log('Wrote samples/bike-hire.csv and samples/shop-prices.csv');
