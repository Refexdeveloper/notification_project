export type CommentMailEntity = 'extrovis' | 'kavis' | 'modepro' | 'pharma' | 'refex';

export type CommentMailAssignee = { names: string[]; email: string };

export type CommentMailDirectory = {
  from: Record<CommentMailEntity, string[]>;
  employeeTo: Record<CommentMailEntity, string[]>;
  sapCc: string[];
  sapFallbackTo: string[];
  sapModules: Record<string, string[]>;
  assignees: CommentMailAssignee[];
};

export const COMMENT_MAIL_ENTITIES: { id: CommentMailEntity; label: string; when: string }[] = [
  { id: 'extrovis', label: 'Extrovis', when: 'Extrovis, or a ticket with no entity' },
  { id: 'kavis', label: 'Kavis', when: 'Entity is Kavis' },
  { id: 'modepro', label: 'ModePro', when: 'Entity is ModePro' },
  { id: 'pharma', label: 'Pharma Pack', when: 'Entity is Pharma Pack or Pharmacare' },
  { id: 'refex', label: 'Refex', when: 'Entity is Refex. SAP routing is not used.' },
];

export const COMMENT_MAIL_MODULES = ['PP/QM', 'MM', 'PM', 'SD', 'BASIS', 'FI', 'WM', 'SECURITY', 'CO', 'PS'];

export const DEFAULT_COMMENT_MAIL_DIRECTORY: CommentMailDirectory = {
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
    { names: ['Kishore Yepuri'], email: 'kishore.yepuri@extrovis.com' },
  ],
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

/** Most NTT mailboxes drop bs.; Prasad only keeps @bs.nttdata.com. */
export function cleanCommentEmail(value: string) {
  let text = String(value || '').trim();
  if (/^prasad\.mandula@(bs\.)?nttdata\.com$/i.test(text)) {
    text = 'Prasad.mandula@bs.nttdata.com';
  } else {
    text = text.replace(/@bs\.nttdata\.com$/i, '@nttdata.com');
  }
  return EMAIL_RE.test(text) ? text : '';
}

function uniqueEmails(list: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  list.forEach((item) => {
    const email = cleanCommentEmail(item);
    const key = email.toLowerCase();
    if (!email || seen.has(key)) return;
    seen.add(key);
    out.push(email);
  });
  return out;
}

export function commentMailEntityKey(entity = '', refex = false): CommentMailEntity {
  if (refex) return 'refex';
  const token = String(entity || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (token.startsWith('kavis')) return 'kavis';
  if (token.startsWith('modepro')) return 'modepro';
  if (token.startsWith('pharmapack') || token.startsWith('pharmacare')) return 'pharma';
  if (token.startsWith('refex')) return 'refex';
  return 'extrovis';
}

function moduleEmails(directory: CommentMailDirectory, sapModule: string) {
  const codes = String(sapModule || '').toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  const out: string[] = [];
  codes.forEach((code) => {
    if (code === 'PP' || code === 'QM') out.push(...(directory.sapModules['PP/QM'] || []));
    else out.push(...(directory.sapModules[code] || []));
  });
  return uniqueEmails(out);
}

export function previewCommentMail(
  directory: CommentMailDirectory,
  input: { entity: CommentMailEntity; sap: boolean; module: string; role: 'employee' | 'agent'; requesterEmail?: string },
) {
  const key = input.entity;
  const from = directory.from[key]?.[0] || '';
  const sap = input.sap && key !== 'refex';
  const supportTo = sap
    ? (moduleEmails(directory, input.module).length
      ? moduleEmails(directory, input.module)
      : uniqueEmails(directory.sapFallbackTo))
    : uniqueEmails(directory.employeeTo[key] || []);
  const baseCc = uniqueEmails(sap ? directory.sapCc : directory.employeeTo[key] || []);
  const requester = cleanCommentEmail(input.requesterEmail || '');
  if (input.role === 'agent' && requester) {
    return {
      from,
      to: [requester],
      cc: baseCc.filter((item) => item.toLowerCase() !== requester.toLowerCase()),
      condition: sap
        ? `${COMMENT_MAIL_ENTITIES.find((item) => item.id === key)?.label} · SAP Yes · agent comment`
        : `${COMMENT_MAIL_ENTITIES.find((item) => item.id === key)?.label} · SAP No · agent comment`,
    };
  }
  const toKeys = new Set(sap ? supportTo.map((item) => item.toLowerCase()) : []);
  return {
    from,
    to: supportTo,
    cc: baseCc.filter((item) => !toKeys.has(item.toLowerCase())),
    condition: sap
      ? `${COMMENT_MAIL_ENTITIES.find((item) => item.id === key)?.label} · SAP Yes · module ${input.module || 'none'} · employee comment`
      : `${COMMENT_MAIL_ENTITIES.find((item) => item.id === key)?.label} · SAP No · employee comment`,
  };
}
