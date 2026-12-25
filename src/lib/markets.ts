/**
 * Market packs: trades, cities, scoring weights and contact notes per country. Pure and
 * client-safe. Adapted from mtk-leads config-industries.mjs and config-locations.mjs.
 * A new country needs an entry here and in places.ts, not new code.
 */
import type { Country } from '@/lib/places';

export type Trade = {
  id: string;
  label: string;
  /** Words in a list's industry column that mean this trade. */
  words: RegExp;
  /** OpenStreetMap tags used by "Find businesses". */
  osm: { key: string; values: string[] }[];
};

export const TRADES: Trade[] = [
  { id: 'handyman', label: 'Handyman, garage doors and home repair', words: /handyman|garage door|home (repair|improvement|service)|renovat|remodel|general contractor/i, osm: [{ key: 'craft', values: ['handyman', 'builder', 'carpenter', 'door_construction'] }, { key: 'shop', values: ['doors', 'garage_door'] }] },
  { id: 'electrical', label: 'Electricians and outdoor lighting', words: /electric(al|ian)|lighting/i, osm: [{ key: 'craft', values: ['electrician'] }, { key: 'shop', values: ['lighting'] }] },
  { id: 'appliance', label: 'Appliance repair', words: /appliance/i, osm: [{ key: 'craft', values: ['electronics_repair'] }, { key: 'shop', values: ['appliance', 'repair'] }] },
  { id: 'plumbing', label: 'Plumbing, heating and cooling', words: /plumb|hvac|heating|cooling|air condition/i, osm: [{ key: 'craft', values: ['plumber', 'hvac', 'heating_engineer'] }] },
  { id: 'landscaping', label: 'Landscaping, roofing and painting', words: /landscap|garden|lawn|roof|paint(er|ing)|gutter/i, osm: [{ key: 'craft', values: ['gardener', 'roofer', 'painter'] }] },
  { id: 'health', label: 'Pharmacies and clinics', words: /pharmac|chemist|clinic|doctor|dentist|dental|medical|hospital/i, osm: [{ key: 'amenity', values: ['pharmacy', 'clinic', 'doctors', 'dentist'] }] },
  { id: 'education', label: 'Schools and academies', words: /school|college|academy|education|tuition|kindergarten/i, osm: [{ key: 'amenity', values: ['school', 'college', 'kindergarten', 'language_school'] }] },
  { id: 'food', label: 'Restaurants and cafes', words: /restaurant|cafe|café|bakery|food|catering|pizza/i, osm: [{ key: 'amenity', values: ['restaurant', 'cafe', 'fast_food'] }, { key: 'shop', values: ['bakery', 'confectionery'] }] },
  { id: 'fashion', label: 'Clothing and tailoring', words: /cloth|fashion|boutique|tailor|fabric|garment|shoes/i, osm: [{ key: 'shop', values: ['clothes', 'fabric', 'shoes', 'boutique'] }, { key: 'craft', values: ['tailor', 'dressmaker'] }] },
  { id: 'electronics', label: 'Electronics, mobiles and furniture', words: /electronic|mobile (phone|shop)|computer|furniture|instal?ment/i, osm: [{ key: 'shop', values: ['electronics', 'mobile_phone', 'computer', 'furniture', 'motorcycle'] }] },
  { id: 'retail', label: 'Shops and general retail', words: /retail|shop|store|gift|jewel|cosmetic|grocer/i, osm: [{ key: 'shop', values: ['cosmetics', 'gift', 'jewelry', 'toys', 'convenience', 'general', 'supermarket'] }] },
  { id: 'dairy', label: 'Dairy and farm supply', words: /dairy|farm|agri|livestock|milk/i, osm: [{ key: 'shop', values: ['dairy', 'farm', 'agrarian'] }] },
  { id: 'wholesale', label: 'Wholesale and logistics', words: /wholesale|distribut|logistic|shipping|supplier|import/i, osm: [{ key: 'shop', values: ['wholesale', 'trade'] }, { key: 'office', values: ['logistics'] }] },
  { id: 'agency', label: 'Agencies, print and photo', words: /agency|marketing|advertis|design|photograph|print/i, osm: [{ key: 'office', values: ['advertising_agency', 'graphic_design'] }, { key: 'craft', values: ['photographer', 'printer'] }] },
  { id: 'realestate', label: 'Estate agents and property', words: /real estate|estate agent|property|realtor/i, osm: [{ key: 'office', values: ['estate_agent'] }] },
  { id: 'fitness', label: 'Gyms and sports', words: /gym|fitness|sport|yoga/i, osm: [{ key: 'leisure', values: ['fitness_centre', 'sports_centre'] }] },
];
export const TRADE_IDS = TRADES.map((t) => t.id);
const byId = new Map(TRADES.map((t) => [t.id, t]));
export const tradeById = (id: string | null | undefined): Trade | null => (id ? (byId.get(id) ?? null) : null);
export const tradeOf = (industry: string | null): string | null => (industry ? (TRADES.find((t) => t.words.test(industry))?.id ?? null) : null);

export type City = { id: string; name: string; region: string; lat: number; lon: number };
export type Market = {
  /** Trades shown first. */
  trades: string[];
  cities: City[];
  currency: 'PKR' | 'USD' | 'GBP' | 'AED' | 'SAR' | 'CAD';
  whatsapp: boolean;
  /** How strong a sign "no website" is, 0-100. Lower where doing without one is normal. */
  noWebsiteNeed: number;
  contactNote: string;
};

const HOME = ['handyman', 'electrical', 'appliance', 'plumbing', 'landscaping'];
const LOCAL = ['health', 'education', 'electronics', 'fashion', 'retail', 'food', 'dairy', 'wholesale'];
const SERVICES = ['agency', 'retail', 'food', 'realestate', 'health', 'fitness'];

export const MARKETS: Record<Country, Market> = {
  PK: {
    trades: LOCAL, currency: 'PKR', whatsapp: true, noWebsiteNeed: 65,
    cities: [
      { id: 'lahore', name: 'Lahore', region: 'Punjab', lat: 31.5497, lon: 74.3436 },
      { id: 'karachi', name: 'Karachi', region: 'Sindh', lat: 24.8607, lon: 67.0011 },
      { id: 'islamabad', name: 'Islamabad', region: 'Islamabad Capital Territory', lat: 33.6844, lon: 73.0479 },
      { id: 'rawalpindi', name: 'Rawalpindi', region: 'Punjab', lat: 33.5651, lon: 73.0169 },
      { id: 'faisalabad', name: 'Faisalabad', region: 'Punjab', lat: 31.4504, lon: 73.135 },
      { id: 'multan', name: 'Multan', region: 'Punjab', lat: 30.1575, lon: 71.5249 },
    ],
    contactNote: 'WhatsApp and phone work best. Write to one person at a time, say who you are, and stop as soon as someone asks. WhatsApp blocks numbers that send bulk messages without consent.',
  },
  US: {
    trades: HOME, currency: 'USD', whatsapp: false, noWebsiteNeed: 90,
    cities: [
      { id: 'houston', name: 'Houston', region: 'Texas', lat: 29.7604, lon: -95.3698 },
      { id: 'dallas', name: 'Dallas', region: 'Texas', lat: 32.7767, lon: -96.797 },
      { id: 'chicago', name: 'Chicago', region: 'Illinois', lat: 41.8781, lon: -87.6298 },
      { id: 'newyork', name: 'New York', region: 'New York', lat: 40.7128, lon: -74.006 },
      { id: 'phoenix', name: 'Phoenix', region: 'Arizona', lat: 33.4484, lon: -112.074 },
      { id: 'denver', name: 'Denver', region: 'Colorado', lat: 39.7392, lon: -104.9903 },
    ],
    contactNote: 'Commercial email needs a true sender and subject, your postal address and a working way to opt out (CAN-SPAM). Do not text or auto-dial without consent (TCPA), and check the do-not-call rules before calling.',
  },
  CA: {
    trades: HOME, currency: 'CAD', whatsapp: false, noWebsiteNeed: 90,
    cities: [
      { id: 'toronto', name: 'Toronto', region: 'Ontario', lat: 43.6532, lon: -79.3832 },
      { id: 'vancouver', name: 'Vancouver', region: 'British Columbia', lat: 49.2827, lon: -123.1207 },
      { id: 'calgary', name: 'Calgary', region: 'Alberta', lat: 51.0447, lon: -114.0719 },
    ],
    contactNote: 'CASL normally needs consent before a commercial email or text. A published business address can count as implied consent only when the message is relevant to that role. Include your postal address and an opt-out.',
  },
  GB: {
    trades: SERVICES, currency: 'GBP', whatsapp: false, noWebsiteNeed: 85,
    cities: [
      { id: 'london', name: 'London', region: 'England', lat: 51.5072, lon: -0.1276 },
      { id: 'birmingham', name: 'Birmingham', region: 'England', lat: 52.4862, lon: -1.8904 },
      { id: 'manchester', name: 'Manchester', region: 'England', lat: 53.4808, lon: -2.2426 },
      { id: 'bradford', name: 'Bradford', region: 'England', lat: 53.796, lon: -1.7594 },
      { id: 'glasgow', name: 'Glasgow', region: 'Scotland', lat: 55.8642, lon: -4.2518 },
    ],
    contactNote: 'PECR lets you email companies, but sole traders and partnerships need consent first. Say who you are, offer an opt-out, and check the TPS and CTPS lists before calling.',
  },
  AE: {
    trades: SERVICES, currency: 'AED', whatsapp: true, noWebsiteNeed: 80,
    cities: [
      { id: 'dubai', name: 'Dubai', region: 'Dubai', lat: 25.2048, lon: 55.2708 },
      { id: 'abudhabi', name: 'Abu Dhabi', region: 'Abu Dhabi', lat: 24.4539, lon: 54.3773 },
      { id: 'sharjah', name: 'Sharjah', region: 'Sharjah', lat: 25.3463, lon: 55.4209 },
    ],
    contactNote: 'Telemarketing is regulated and fines are high: get permission before calling or messaging to sell. A personal introduction or a reply to their own enquiry is the safer start.',
  },
  SA: {
    trades: SERVICES, currency: 'SAR', whatsapp: true, noWebsiteNeed: 80,
    cities: [
      { id: 'riyadh', name: 'Riyadh', region: 'Riyadh Province', lat: 24.7136, lon: 46.6753 },
      { id: 'jeddah', name: 'Jeddah', region: 'Makkah Province', lat: 21.4858, lon: 39.1925 },
      { id: 'dammam', name: 'Dammam', region: 'Eastern Province', lat: 26.4207, lon: 50.0888 },
    ],
    contactNote: 'Advertising messages need the receiver’s consent and a way to stop them. Personal data is covered by the PDPL. Arabic first is usually expected.',
  },
};
