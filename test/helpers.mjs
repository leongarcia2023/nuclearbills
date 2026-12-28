export const words = n => Array.from({ length: n }, (_, i) => ['the', 'commission', 'shall', 'report', 'annually', 'on', 'matters', 'of', 'state', 'concern'][i % 10]).join(' ');
export const scraped = (o = {}) => ({
  legislative_session: '90R', identifier: 'HB 14', title: 'Relating to funding for advanced nuclear reactors.', classification: ['bill'], abstracts: [], sponsorships: [{ name: 'Harris', primary: true }],
  actions: [{ date: '2026-11-12', description: 'Filed', organization_id: '~{"classification": "lower"}', classification: ['filing'] }],
  versions: [{ note: 'Introduced', date: '2026-11-12', links: [{ url: 'https://capitol.example/HB14I.pdf', media_type: 'application/pdf' }] }],
  sources: [{ url: 'https://capitol.example/BillLookup/History.aspx?LegSess=90R&Bill=HB14' }], ...o,
});
export const TX = { ident: '90R', key: '2027', name: '90th Legislature (2027)', start: '2027-01-12', end: '2027-05-31' };
