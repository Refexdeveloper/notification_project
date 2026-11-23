'use strict';

const { withPoolClient, isDatabaseConfigured } = require('./db');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;
const ENTITY_KEYS = ['extrovis', 'kavis', 'modepro', 'pharma', 'refex'];
const MODULE_KEYS = ['PP/QM', 'MM', 'PM', 'SD', 'BASIS', 'FI', 'WM', 'SECURITY', 'CO', 'PS'];

const DEFAULT_DIRECTORY = {
  from: {
    extrovis: ['itsupport@extrovis.com'],
    kavis: ['itsupport@kavispharma.com'],
    modepro: ['itsupport@modepro.com'],
    pharma: ['itsupport@extrovis.com'],
    refex: ['helpdesk@refex.co.in'],
  },
  employeeTo: {
    extrovis: ['itsupport@extrovis.com'],
    kavis: ['Jon.Hudanich@kavispharma.com', 'Vidhya.Kumar@kavispharma.com'],
    modepro: ['pradip.kakade@modepro.com'],
    pharma: ['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu'],
    refex: ['helpdesk@refex.co.in'],
  },
  sapCc: [
    'Sarwar.Syed@nttdata.com',
    'Chandana.Metikala@nttdata.com',
    'kishore.yepuri@extrovis.com',
    'Vishnu.Vishwanadh@refexls.com',
    'Naveen.Gudla@refexls.com',
  ],
  sapFallbackTo: ['kishore.yepuri@extrovis.com'],
  sapModules: {
    'PP/QM': ['Sumeet.Dongre@nttdata.com'],
    MM: ['chinmayee.maharana@nttdata.com', 'Prasad.mandula@bs.nttdata.com'],
    PM: ['naveenkumar.thumukunta@nttdata.com'],
    SD: ['Tanuja.Villa@nttdata.com', 'Anusha.Shyamala@nttdata.com'],
    BASIS: ['KarthikeyaSriVasthav.Annaluru@nttdata.com'],
    FI: ['Nithyasree.PA@nttdata.com'],
    WM: ['SeshaSaiPrasanna.Kandikuppa@nttdata.com'],
    SECURITY: ['Waliullah.Md@nttdata.com'],
    CO: ['VenugopalaReddy.Yerreddu@nttdata.com'],
    PS: ['Ganesh11.Sable@nttdata.com'],
  },
  assignees: [
    { names: ['Sumeet Dongre', 'Dongre Sumeet', 'Sandesh Dandage', 'Dandage Sandesh'], email: 'Sumeet.Dongre@nttdata.com' },
    { names: ['Chinmayee Maharana', 'Maharana Chinmayee'], email: 'chinmayee.maharana@nttdata.com' },
    { names: ['Prasad Mandula', 'Mandula Prasad'], email: 'Prasad.mandula@bs.nttdata.com' },
    { names: ['Naveen Thumukunta', 'Naveenkumar Thumukunta'], email: 'naveenkumar.thumukunta@nttdata.com' },
    { names: ['Tanuja Villa', 'Villa Tanuja'], email: 'Tanuja.Villa@nttdata.com' },
    { names: ['Anusha Shyamala'], email: 'Anusha.Shyamala@nttdata.com' },
    { names: ['Karthikeya Sri Vasthav Annaluru', 'KarthikeyaSriVasthav Annaluru', 'Annaluru Karthikeya'], email: 'KarthikeyaSriVasthav.Annaluru@nttdata.com' },
    { names: ['Nithya Sree', 'Nithyasree PA'], email: 'Nithyasree.PA@nttdata.com' },
    { names: ['Sesha Sai Prasanna Kandikuppa', 'SeshaSaiPrasanna Kandikuppa', 'Sesha Sai'], email: 'SeshaSaiPrasanna.Kandikuppa@nttdata.com' },
    { names: ['Waliullah Md', 'Md Waliullah'], email: 'Waliullah.Md@nttdata.com' },
    { names: ['Venugopala Reddy Yerreddu', 'VenugopalaReddy Yerreddu'], email: 'VenugopalaReddy.Yerreddu@nttdata.com' },
    { names: ['Ganesh Sable', 'Ganesh11 Sable'], email: 'Ganesh11.Sable@nttdata.com' },
    { names: ['Sarwar Syed'], email: 'sarwar.syed@nttdata.com' },
    { names: ['Chandana Metikala'], email: 'chandana.metikala@nttdata.com' },
    { names: ['Nagesh Boyina'], email: 'nagesh.boyina@extrovis.com' },
    { names: ['Balaraju Ilaveni'], email: 'balaraju.ilaveni@extrovis.com' },
    { names: ['Vishnu Gullapally'], email: 'Vishnu.Gullapally@extrovis.com' },
    { names: ['Koteswara Rao Patchava', 'Koti Patchava'], email: 'Koti.Patchava@extrovis.com' },
    { names: ['Gundeboyina Rajendra', 'Rajendra Gundeboyina'], email: 'rajendra.g@extrovis.com' },
    { names: ['Upendra Kumar Boddu', 'Upendrakumar Boddu'], email: 'Upendrakumar.Boddu@extrovis.com' },
    { names: ['Jon Hudanich', 'Jon P Hudanich'], email: 'Jon.Hudanich@kavispharma.com' },
    { names: ['Vidhya Kumar', 'Vidhya S Kumar'], email: 'Vidhya.Kumar@kavispharma.com' },
    { names: ['Pradip Kakade'], email: 'pradip.kakade@modepro.com' },
    { names: ['Kishore Yepuri'], email: 'kishore.yepuri@extrovis.com' },
  ],
};

/** Most NTT mailboxes drop bs.; Prasad only keeps @bs.nttdata.com. */
function cleanEmail(value) {
  let text = String(value || '').trim();
  if (/^prasad\.mandula@(bs\.)?nttdata\.com$/i.test(text)) {
    text = 'Prasad.mandula@bs.nttdata.com';
  } else {
    text = text.replace(/@bs\.nttdata\.com$/i, '@nttdata.com');
  }
  return EMAIL_RE.test(text) ? text : '';
}

function cleanList(list, limit = 12) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const email = cleanEmail(item);
    const key = email.toLowerCase();
    if (!email || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeDirectory(input) {
  const source = input && typeof input === 'object' ? input : {};
  const from = {};
  const employeeTo = {};
  for (const key of ENTITY_KEYS) {
    const fromList = cleanList(source.from?.[key], 1);
    const toList = cleanList(source.employeeTo?.[key]);
    from[key] = fromList.length ? fromList : DEFAULT_DIRECTORY.from[key].slice();
    employeeTo[key] = toList.length ? toList : DEFAULT_DIRECTORY.employeeTo[key].slice();
  }
  const sapModules = {};
  for (const key of MODULE_KEYS) {
    const list = cleanList(source.sapModules?.[key]);
    sapModules[key] = list.length ? list : DEFAULT_DIRECTORY.sapModules[key].slice();
  }
  const assignees = [];
  for (const row of Array.isArray(source.assignees) ? source.assignees : []) {
    const email = cleanEmail(row?.email);
    const names = [...new Set((Array.isArray(row?.names) ? row.names : [])
      .map((name) => String(name || '').trim())
      .filter(Boolean))].slice(0, 8);
    if (!email || !names.length) continue;
    assignees.push({ names, email });
  }
  return {
    from,
    employeeTo,
    sapCc: cleanList(source.sapCc, 16).length ? cleanList(source.sapCc, 16) : DEFAULT_DIRECTORY.sapCc.slice(),
    sapFallbackTo: cleanList(source.sapFallbackTo, 1).length
      ? cleanList(source.sapFallbackTo, 1)
      : DEFAULT_DIRECTORY.sapFallbackTo.slice(),
    sapModules,
    assignees: assignees.length ? assignees : DEFAULT_DIRECTORY.assignees.map((row) => ({ ...row, names: row.names.slice() })),
  };
}

async function ensureTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS engagement_reporting.comment_mail_directory (
      id text PRIMARY KEY,
      document jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function readCommentMailDirectory() {
  if (!isDatabaseConfigured()) return { directory: normalizeDirectory(DEFAULT_DIRECTORY), source: 'builtin' };
  try {
    return await withPoolClient(async (client) => {
      await ensureTable(client);
      const result = await client.query(
        `SELECT document, updated_at FROM engagement_reporting.comment_mail_directory WHERE id = 'default'`,
      );
      if (!result.rows.length) {
        return { directory: normalizeDirectory(DEFAULT_DIRECTORY), source: 'builtin' };
      }
      return {
        directory: normalizeDirectory(result.rows[0].document),
        source: 'saved',
        updated_at: result.rows[0].updated_at,
      };
    });
  } catch {
    return { directory: normalizeDirectory(DEFAULT_DIRECTORY), source: 'builtin' };
  }
}

async function saveCommentMailDirectory(input) {
  const directory = normalizeDirectory(input);
  if (!isDatabaseConfigured()) {
    const error = new Error('Database is not configured');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }
  return withPoolClient(async (client) => {
    await ensureTable(client);
    await client.query(
      `INSERT INTO engagement_reporting.comment_mail_directory (id, document, updated_at)
       VALUES ('default', $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET document = EXCLUDED.document, updated_at = now()`,
      [JSON.stringify(directory)],
    );
    return directory;
  });
}

module.exports = {
  DEFAULT_DIRECTORY,
  normalizeDirectory,
  readCommentMailDirectory,
  saveCommentMailDirectory,
};
