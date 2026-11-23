'use strict';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

/** Built-in book. The Notification Engine page can replace this over HTTP. */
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

const ENTITY_KEYS = ['extrovis', 'kavis', 'modepro', 'pharma', 'refex'];

function cloneDirectory(value = DEFAULT_DIRECTORY) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

/** Most NTT mailboxes drop bs.; Prasad only keeps @bs.nttdata.com. */
function rewriteNttDataEmail(value) {
  const email = String(value || '').trim();
  if (!email) return '';
  if (/^prasad\.mandula@(bs\.)?nttdata\.com$/i.test(email)) {
    return 'Prasad.mandula@bs.nttdata.com';
  }
  return email.replace(/@bs\.nttdata\.com$/i, '@nttdata.com');
}

function uniqueEmails(list) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const text = rewriteNttDataEmail(item);
    const key = normalizeEmail(text);
    if (!key || !EMAIL_RE.test(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function entityKey(entity = '', refex = false) {
  if (refex) return 'refex';
  const token = String(entity || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (token.startsWith('kavis')) return 'kavis';
  if (token.startsWith('modepro')) return 'modepro';
  if (token.startsWith('pharmapack') || token.startsWith('pharmacare')) return 'pharma';
  if (token.startsWith('refex')) return 'refex';
  return 'extrovis';
}

function nameTokens(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\(user\)|\(role\)/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3);
}

function tokenHit(left, right) {
  if (left === right) return true;
  if (left.length < 4 || right.length < 4) return false;
  return left.includes(right) || right.includes(left);
}

function personMatches(blobs, names) {
  const person = [];
  (names || []).forEach((name) => {
    nameTokens(name).forEach((token) => {
      if (!person.includes(token)) person.push(token);
    });
  });
  const significant = person.filter((token) => token.length >= 4);
  if (!significant.length) return false;
  const longest = significant.slice().sort((a, b) => b.length - a.length)[0];
  const others = significant.filter((token) => token !== longest);
  return blobs.some((blob) => {
    const hasLongest = blob.some((token) => tokenHit(token, longest));
    if (!hasLongest) return false;
    if (!others.length) return true;
    return others.some((token) => blob.some((item) => tokenHit(item, token)));
  });
}

function moduleEmails(directory, sapModule) {
  const modules = directory.sapModules || {};
  const codes = String(sapModule || '').toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const out = [];
  codes.forEach((code) => {
    if (code === 'PP' || code === 'QM') out.push(...(modules['PP/QM'] || modules.PP || modules.QM || []));
    else out.push(...(modules[code] || []));
  });
  return uniqueEmails(out);
}

function sapAssigneeEmails(directory, assignedTo, sapModule) {
  const blobs = [];
  String(assignedTo || '').split(',').forEach((part) => {
    const tokens = nameTokens(part);
    if (tokens.length) blobs.push(tokens);
  });
  const whole = nameTokens(assignedTo);
  if (whole.length) blobs.push(whole);
  const matched = uniqueEmails(
    (directory.assignees || [])
      .filter((person) => personMatches(blobs, person.names))
      .map((person) => person.email),
  );
  if (matched.length) {
    const codes = String(sapModule || '').toUpperCase().split(/[^A-Z]+/).filter(Boolean);
    if (codes.includes('SD')) return moduleEmails(directory, 'SD');
    return matched;
  }
  const fromModule = moduleEmails(directory, sapModule);
  if (fromModule.length) return fromModule;
  return uniqueEmails(directory.sapFallbackTo || []);
}

function sapOn(value) {
  if (value === true || value === 1) return true;
  const text = String(value ?? '').trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1' || text === 'y';
}

function resolveCommentRecipients(directory, routing = {}) {
  const book = directory && directory.from ? directory : DEFAULT_DIRECTORY;
  const key = entityKey(routing.entity, routing.refex);
  const from = uniqueEmails(book.from?.[key] || book.from?.extrovis || [])[0] || 'itsupport@extrovis.com';
  const employee = String(routing.role || '').trim().toLowerCase() !== 'agent';
  const requester = normalizeEmail(routing.requesterEmail);
  const sap = sapOn(routing.sap) && key !== 'refex';
  const supportTo = sap
    ? sapAssigneeEmails(book, routing.assignedTo, routing.sapModule)
    : uniqueEmails(book.employeeTo?.[key] || []);
  const baseCc = uniqueEmails(sap ? book.sapCc : book.employeeTo?.[key]);
  if (!employee && requester) {
    return {
      from,
      to: [String(routing.requesterEmail).trim()],
      cc: baseCc.filter((item) => normalizeEmail(item) !== requester),
      replyTo: '',
    };
  }
  const toKeys = new Set(sap ? supportTo.map((item) => normalizeEmail(item)) : []);
  return {
    from,
    to: supportTo,
    cc: baseCc.filter((item) => !toKeys.has(normalizeEmail(item))),
    replyTo: sap ? supportTo.join(', ') : '',
  };
}

let cached = null;
let cachedAt = 0;

async function loadDirectory() {
  const now = Date.now();
  if (cached && now - cachedAt < 30_000) return cached;
  const url = String(process.env.COMMENT_MAIL_DIRECTORY_URL || '').trim();
  const token = String(process.env.COMMENT_MAIL_DIRECTORY_TOKEN || process.env.COMMENT_MAIL_API_KEY || '').trim();
  if (!url || !token) {
    cached = cloneDirectory();
    cachedAt = now;
    return cached;
  }
  try {
    const response = await fetch(url, { headers: { 'X-API-Key': token } });
    if (!response.ok) throw new Error(`directory ${response.status}`);
    const body = await response.json();
    const document = body?.data?.directory || body?.directory || body?.data;
    if (!document || !document.from || !document.sapCc) throw new Error('directory shape');
    cached = document;
    cachedAt = now;
    return cached;
  } catch (err) {
    console.warn(JSON.stringify({ msg: 'comment-mail directory fallback', error: err?.message || String(err) }));
    cached = cloneDirectory();
    cachedAt = now;
    return cached;
  }
}

async function applyRouting(body, parsed) {
  const routing = body?.routing;
  if (!routing || typeof routing !== 'object') return parsed;
  const directory = await loadDirectory();
  const resolved = resolveCommentRecipients(directory, routing);
  if (!resolved.to.length) return { error: 'At least one valid to email is required' };
  return {
    ...parsed,
    to: resolved.to.map((item) => normalizeEmail(item)),
    cc: resolved.cc.map((item) => normalizeEmail(item)).filter(Boolean),
    displayFrom: normalizeEmail(resolved.from),
    replyTo: resolved.replyTo || normalizeEmail(resolved.from),
  };
}

module.exports = {
  DEFAULT_DIRECTORY,
  applyRouting,
  cloneDirectory,
  entityKey,
  loadDirectory,
  resolveCommentRecipients,
};
