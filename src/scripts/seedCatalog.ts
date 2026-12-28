import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { ServiceArea } from '../modules/serviceArea/serviceArea.model.js';
import { WasteCategory } from '../modules/wasteCategory/wasteCategory.model.js';

export const TEST_FIXTURE_NAME_PATTERN = /^(?:P7|P9)_/;

export interface CatalogSeedCategory {
  name: string;
  description: string;
  image: string;
  acceptedWaste: string[];
  pricePerKg: number;
}

export interface CatalogSeedArea {
  name: string;
  city: string;
  district: string;
  description: string;
}

const DEFAULT_IMAGE_BASE_URL = 'https://clean-bangla.vercel.app';

export function buildCleanCategories(
  frontendOrigin = DEFAULT_IMAGE_BASE_URL,
): CatalogSeedCategory[] {
  const baseUrl = frontendOrigin.replace(/\/+$/, '');
  return [
    {
      name: 'Plastic & PET Bottles',
      description:
        'Clean household plastic containers, water and beverage bottles, and rigid HDPE packaging sorted for recycling.',
      image: `${baseUrl}/categories/plastic-pet.svg`,
      acceptedWaste: ['PET Bottles', 'HDPE Containers', 'Clean Food Tubs'],
      pricePerKg: 25,
    },
    {
      name: 'Paper & Cardboard',
      description:
        'Dry newspapers, office paper, corrugated shipping cartons, and Clean paperboard kept free from grease or moisture.',
      image: `${baseUrl}/categories/paper-cardboard.svg`,
      acceptedWaste: ['Cardboard Boxes', 'Newspapers', 'Office Paper'],
      pricePerKg: 18,
    },
    {
      name: 'Metal & Aluminum Cans',
      description:
        'Rinsed beverage cans, food tins, aluminum foil trays, and non-hazardous household scrap metal items.',
      image: `${baseUrl}/categories/metal-aluminum.svg`,
      acceptedWaste: ['Aluminum Cans', 'Steel Food Tins', 'Clean Scrap Metal'],
      pricePerKg: 45,
    },
    {
      name: 'Glass & Beverage Bottles',
      description:
        'Intact household jars, sauce bottles, and clear or colored glass bottles packed safely for collection.',
      image: `${baseUrl}/categories/glass-bottles.svg`,
      acceptedWaste: ['Glass Jars', 'Beverage Bottles', 'Food Containers'],
      pricePerKg: 15,
    },
    {
      name: 'Organic & Kitchen Waste',
      description:
        'Biodegradable fruit and vegetable peels, coffee grounds, tea leaves, and garden trimmings suitable for composting.',
      image: `${baseUrl}/categories/organic-waste.svg`,
      acceptedWaste: ['Fruit & Veg Scraps', 'Garden Clippings', 'Coffee Grounds'],
      pricePerKg: 12,
    },
    {
      name: 'E-Waste & Small Electronics',
      description:
        'Retired cables, chargers, keyboards, circuit boards, and small broken electronics handled by specialized recyclers.',
      image: `${baseUrl}/categories/e-waste.svg`,
      acceptedWaste: ['Cables & Chargers', 'Keyboards', 'Small Appliances'],
      pricePerKg: 60,
    },
  ];
}

export const CLEAN_SERVICE_AREAS: readonly CatalogSeedArea[] = [
  {
    name: 'Dhanmondi',
    city: 'Dhaka',
    district: 'Dhaka',
    description:
      'Residential and commercial doorstep pickup across Dhanmondi Road 1–27, Satmasjid Road, and Kalabagan.',
  },
  {
    name: 'Gulshan',
    city: 'Dhaka',
    district: 'Dhaka',
    description:
      'Scheduled waste collection and sorted recycling pickups across Gulshan 1, Gulshan 2, and Niketan.',
  },
  {
    name: 'Banani',
    city: 'Dhaka',
    district: 'Dhaka',
    description:
      'Doorstep household and office recycling pickup service covering Banani blocks A–M.',
  },
  {
    name: 'Uttara',
    city: 'Dhaka',
    district: 'Dhaka',
    description:
      'Coverage across Uttara Sectors 1–14 for residential recyclables and organic waste.',
  },
  {
    name: 'Mirpur',
    city: 'Dhaka',
    district: 'Dhaka',
    description:
      'Scheduled collection covering Mirpur Sections 1, 2, 10, 11, 12, and Pallabi.',
  },
  {
    name: 'Motijheel',
    city: 'Dhaka',
    district: 'Dhaka',
    description:
      'Commercial paper, cardboard, and e-waste pickup coverage across Motijheel and Paltan.',
  },
];

function buildAreaKey(name: string, city: string, district: string): string {
  return `${name.trim().toLowerCase()}::${city.trim().toLowerCase()}::${district.trim().toLowerCase()}`;
}

export function resolveCatalogImageBaseUrl(
  rawOverride?: string,
): string {
  const candidate = rawOverride?.trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (
        parsed.hostname !== 'localhost' &&
        parsed.hostname !== '127.0.0.1'
      ) {
        return parsed.toString().replace(/\/+$/, '');
      }
    } catch {
      // fall through to deployed production origin
    }
  }
  return DEFAULT_IMAGE_BASE_URL;
}

export async function runSeedCatalog(
  argvList: string[] = process.argv.slice(2),
): Promise<number> {
  const argv = new Set(argvList);
  const execute =
    argv.has('--execute') && argv.has('--confirm-catalog-setup');

  await connectDB();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('Database connection is not ready');
  }

  const imageBaseUrl = resolveCatalogImageBaseUrl(
    process.env.CATALOG_IMAGE_BASE_URL ?? process.env.FRONTEND_URL,
  );
  const categories = buildCleanCategories(imageBaseUrl);

  const testCategories = await WasteCategory.find({
    name: TEST_FIXTURE_NAME_PATTERN,
    isActive: true,
  }).select({ name: 1, _id: 1 });

  const testAreas = await ServiceArea.find({
    name: TEST_FIXTURE_NAME_PATTERN,
    isActive: true,
  }).select({ name: 1, _id: 1 });

  console.log(`Mode: ${execute ? 'EXECUTE' : 'DRY-RUN (read-only)'}`);
  console.log(`Database: ${db.databaseName}`);
  console.log(
    `Active P7/P9 test categories to deactivate: ${testCategories.map((c) => c.name).join(', ') || 'none'}`,
  );
  console.log(
    `Active P7/P9 test service areas to deactivate: ${testAreas.map((a) => a.name).join(', ') || 'none'}`,
  );
  console.log(`Clean categories to ensure active: ${categories.length}`);
  console.log(`Clean service areas to ensure active: ${CLEAN_SERVICE_AREAS.length}`);

  if (!execute) {
    console.log(
      'DRY-RUN complete. No records modified. Re-run with: npm.cmd run seed:catalog -- --execute --confirm-catalog-setup',
    );
    return 0;
  }

  // Deactivate legacy P7/P9 test fixtures non-destructively (keeps historical request ObjectIds valid)
  if (testCategories.length > 0) {
    await WasteCategory.updateMany(
      { _id: { $in: testCategories.map((c) => c._id) } },
      { $set: { isActive: false } },
    );
  }
  if (testAreas.length > 0) {
    await ServiceArea.updateMany(
      { _id: { $in: testAreas.map((a) => a._id) } },
      { $set: { isActive: false } },
    );
  }

  for (const cat of categories) {
    const normalizedName = cat.name.trim().toLowerCase();
    await WasteCategory.findOneAndUpdate(
      { normalizedName },
      {
        $set: {
          name: cat.name,
          normalizedName,
          description: cat.description,
          image: cat.image,
          acceptedWaste: cat.acceptedWaste,
          pricePerKg: cat.pricePerKg,
          isActive: true,
        },
      },
      { upsert: true, new: true },
    );
  }

  for (const area of CLEAN_SERVICE_AREAS) {
    const normalizedKey = buildAreaKey(area.name, area.city, area.district);
    await ServiceArea.findOneAndUpdate(
      { normalizedKey },
      {
        $set: {
          name: area.name,
          city: area.city,
          district: area.district,
          description: area.description,
          normalizedKey,
          isActive: true,
        },
      },
      { upsert: true, new: true },
    );
  }

  console.log('Catalog cleanup and setup completed cleanly.');
  return 0;
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  runSeedCatalog()
    .then(async (code) => {
      await mongoose.disconnect().catch(() => {});
      process.exit(code);
    })
    .catch(async (err) => {
      console.error('Catalog setup failed:', err instanceof Error ? err.message : err);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    });
}
