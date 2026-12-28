// The keyword rules. They decide two things, for free, on every bill in every state:
//   isNuclear(title, summary)   does the bill say it is about nuclear power?
//   scanText(full text)         does the text mention nuclear, or touch the energy law nuclear lives under?
// Anything either one catches goes on to be read. The rules never rule a bill out by themselves once it is caught.
// They cast wide on purpose, because Claude's reading is what decides.
//
// EXCLUDE takes out the phrases that use "nuclear" for something else: medicine, weapons, families, tort reform's
// "nuclear verdicts", fusion centers and fusion voting, oil-field radioactivity, a baseball team.

const EXCLUDE = [
  /\bnuclear medicine\b/gi,
  /\bnuclear pharmac(y|ies|ists?)\b/gi,
  /\bnuclear (medical|imaging|cardiology|radiology|stress tests?)\b/gi,
  /\bnuclear magnetic resonance\b/gi,
  /\bradiopharmac\w*/gi,
  /\bnuclear famil(y|ies)\b/gi,
  /\b(nuclear|atomic) (weapons?|war|warfare|arms|armaments?|disarmament|deterren(t|ce)|attacks?|strikes?|threats?|annihilation|holocaust|bombs?|bombings?|missiles?|tests?|testing|explosions?|blasts?|detonations?|proliferation|non-?proliferation|freeze)\b/gi,
  /\b(treaty on the )?prohibition of nuclear weapons\b/gi,
  /\bnuclear[- ]armed\b/gi,
  /\bnuclear[- ]free (world|future)\b/gi,
  /\bnuclear (verdicts?|settlements?)\b/gi,
  /\bnuclear option\b/gi,
  /\bnuclear (submarine|navy|naval) veterans?\b/gi,
  /\bfusion (centers?|voting|ballots?|candidates?)\b/gi,
  /\bspinal fusion\b/gi,
  /\batomic veterans?\b/gi,
  /\bradiation[- ]exposed veterans?\b/gi,
  /\bradiation exposure compensation\b/gi,
  /\bdownwinders?\b/gi,
  /\bnaturally occurring radioactive( materials?)?\b/gi,
  /\btechnologically enhanced( naturally occurring)?( radioactive)?( materials?)?\b/gi,
  /\bT?E?NORM\b/g,
  /\b(Albuquerque )?Isotopes (Park|baseball|team|stadium)\b/gi,
  /\bAlbuquerque Isotopes\b/gi,
];

// Phrases that would set off a topic for the wrong reason ("declaring an emergency" is how several states
// make a bill take effect at once; it says nothing about emergency planning).
const TOPIC_NOISE = [
  /\bdeclar(e|es|ed|ing) an? emergency\b[^.;]*/gi,
  /\bemergency (clause|measure)\b/gi,
  /\bwith an emergency\b/gi,
  /\b(effective|takes effect) (on|upon) (passage|approval)\b/gi,
];

const CORE = [
  /\bnuclear\b/i,
  /\breactors?\b/i,
  /\bmicro-?reactors?\b/i,
  /\bSMRs?\b/,
  /\bfission\w*\b/i,
  /\buranium\b/i, /\bthorium\b/i, /\bplutonium\b/i, /\btritium\b/i,
  /\bHALEU\b/,
  /\batomic (energy|power)\b/i,
  /\bradioactive\b/i,
  /\bspent fuel\b/i,
  /\bfusion (energy|power|reactors?|machines?|devices?|facilit(y|ies)|systems?|technolog(y|ies)|research|plants?|generation|industry|developers?)\b/i,
  /\b(radio)?isotopes?\b/i,
  /\bemergency planning zones?\b/i,
  /\bagreement state\b/i,
  /\blow-?level waste\b/i,
  /\bdecommissioning trust\b/i,
];

// a and b within a clause of each other, either way round
const near = (a, b, gap = 80) =>
  new RegExp(`\\b(${a})\\b[^.;:]{0,${gap}}\\b(${b})|\\b(${b})\\b[^.;:]{0,${gap}}\\b(${a})\\b`, 'i');
const PLANT = 'nuclear|reactors?|power plants?|plants?|units?|generat\\w*|facilit(y|ies)|construct\\w*|waste|fission|stations?';

// Topics a bill can carry (several at once). Order is the order the page shows them in.
export const TOPICS = [
  { id: 'moratorium', label: 'Moratoria and bans', re: [
    /\bmoratori\w*/i, /\bvoter approval\b/i, /\blift(s|ing)? (the )?(ban|moratorium|prohibition)/i,
    near('prohibit\\w*|prohibitions?|ban|bans|banning|banned|restrictions?', PLANT),
  ] },
  { id: 'advanced', label: 'Advanced reactors and SMRs', re: [
    /\badvanced (nuclear|reactors?|fission)/i, /\bsmall modular\b/i, /\bSMRs?\b/, /\bmicro-? ?reactors?\b/i,
    /\bmodular (nuclear|reactors?)/i, /\bnext[- ]generation (nuclear|reactors?)/i, /\bgen(eration)?[- ](III\+|IV|4)\b/i,
    /\bmolten[- ]salt\b/i, /\bhigh[- ]temperature (gas|reactors?)/i, /\bsodium[- ]cooled\b/i, /\bnuclear innovation\b/i,
    /\breactor (pilot|demonstration)/i, near('pilot (program|project)s?', 'nuclear|reactors?', 50),
  ] },
  { id: 'siting', label: 'Siting and licensing', re: [
    /\bsiting\b/i, /\bsites? (selection|suitability|permits?|certificat\w*)\b/i, near('sites?', 'nuclear|reactors?', 30),
    /\b(construction|operating|site|state|local|environmental|building) permits?\b/i, /\bpermitting\b/i,
    /\blicens(e|es|ed|ing|ure)\b/i, /\bcertificates? of (need|public (convenience|need))/i, /\bzoning\b/i, /\bland use\b/i,
    /\bearly site\b/i, /\bpre-?empt\w*/i, /\bagreement state\b/i, /\bnuclear regulatory commission\b/i, /\bNRC\b/,
    near('regulat\\w*', 'nuclear|reactors?|radioactive|radiation', 40),
  ] },
  { id: 'utilities', label: 'Utilities and cost recovery', re: [
    /\bcost recovery\b/i, /\brecover(y|ing)? (of )?(prudent|costs?)\b/i, /\bconstruction work in progress\b/i, /\bCWIP\b/,
    /\brate ?payers?\b/i, /\brate (base|case|making|recovery|increases?)\b/i, /\bratemaking\b/i,
    /\b(public )?(utilit(y|ies)|service) commission\b/i, /\bpublic utilit/i,
    /\belectric (utilit|cooperative|compan|provider|supplier|service)/i, /\bintegrated resource plan/i, /\bsecuritiz\w*/i,
    /\bpower purchase\b/i, /\bprocure(ment|s|d)?\b/i, /\bmunicipal (electric|power|utilit)/i, /\btariffs?\b/i,
  ] },
  { id: 'standards', label: 'Energy standards and definitions', re: [
    /\bclean energy (standard|portfolio|target|goal|plan|credit|definition)s?\b/i,
    /\b(renewable|alternative|clean) (energy )?(portfolio|resource) standards?\b/i, /\b(RPS|CES)\b/,
    /\bzero[- ](carbon|emissions?)\b(?! credits?)/i, /\bcarbon[- ](free|neutral)\b/i, /\bclean (energy|electricity|power|resources?)\b/i,
    /\brenewable\w*/i, /\bgreenhouse gas/i, /\bemissions? (reduction|standard|target)s?/i, /\bclimate\b/i,
    /\bdecarboni[sz]/i, /\bfirm (clean|power|dispatchable)/i, /\bbaseload\b/i, /\bdispatchable\b/i,
    near('reliab(le|ility)', 'energy|power|electric\\w*|resources?|generation', 30), /\benergy (policy|plan|definitions?)\b/i,
  ] },
  { id: 'funding', label: 'Incentives and funding', re: [
    /\btax(es|ed|ation|able)?\b/i, /\bcredits?\b/i, /\bexempt(s|ion|ions)?\b/i, /\bincentives?\b/i, /\bgrants?\b/i,
    /\bloans?\b/i, /\bfund(s|ing|ed)?\b/i, /\bbonds?\b/i, /\bfinanc(e|es|ed|ing|ial)\b/i, /\bappropriat\w*/i,
    /\binvest(s|ment|ments|ing)?\b/i, /\babatements?\b/i, /\bpayments? in lieu\b/i, /\bPILOTs?\b/, /\brebates?\b/i,
    /\bsubsid\w*/i, /\bbudget\b/i,
  ] },
  { id: 'workforce', label: 'Workforce and education', re: [
    /\bworkforce\b/i, /\btraining\b/i, /\beducat\w*/i, /\buniversit(y|ies)\b/i, /\bcolleges?\b/i, /\bapprentice\w*/i,
    /\bcurricul\w*/i, /\bscholarships?\b/i, /\bstudents?\b/i, /\bschools?\b/i, /\bcareers?\b/i, /\bjobs\b/i,
  ] },
  { id: 'studies', label: 'Studies and task forces', re: [
    /\bstud(y|ies)\b/i, /\btask ?forces?\b/i, /\bworking groups?\b/i, /\bfeasibility\b/i, /\bassessment (of|on)\b/i,
    /\bevaluat\w*/i, /\breport (on|regarding|assessing)\b/i, /\broadmaps?\b/i, /\bstrategic (plan|framework)/i, /\badvisory\b/i,
    /\b(energy|nuclear|state|advisory) councils?\b/i, /\bconsortium\b/i, /\b(joint|interim|legislative|select|special) committees?\b/i,
    /\b(nuclear|energy) (authority|office|commission|council|caucus|consortium|board|alliance|hub|campus)\b/i,
    near('office', 'nuclear', 30),
  ] },
  { id: 'fuel', label: 'Fuel and uranium', re: [
    /\buranium\b/i, /\bthorium\b/i, /\bplutonium\b/i, /\benrich(ed|ment|ing)\b/i, /\bHALEU\b/,
    /\bfuel (fabrication|cycle|supply|supplies|production|manufactur\w*)\b/i, /(?<!spent |used )\bnuclear fuel\b/i,
    near('recycl\\w*|reprocess\\w*', 'fuel|nuclear|spent|used', 40), /\bmining\b/i, /\bin[- ]situ\b/i,
  ] },
  { id: 'waste', label: 'Waste and decommissioning', re: [
    /\b(nuclear|radioactive|high-?level|low-?level|hazardous|mixed|transuranic) wastes?\b/i,
    /\bwaste (isolation|disposal|storage|management|repositor\w*)\b/i, /\bspent (nuclear )?fuel\b/i, /\bused (nuclear )?fuel\b/i,
    /\b(interim|dry|cask|consolidated|fuel|waste) storage\b/i, /\bstorage of (spent|used|nuclear|radioactive|high-level)/i,
    /\brepositor\w*/i, /\bdecommission\w*/i, /\bdisposal\b/i, /\bcompacts?\b/i, /\bISFSI\b/, /\bdry casks?\b/i,
  ] },
  { id: 'plants', label: 'Existing plants', re: [
    /\brestart\w*/i, /\breopen\w*/i, /\brecommission\w*/i, /\buprat\w*/i, /\brelicens\w*/i, /\blicense (extension|renewal)s?/i,
    /\blife extension\b/i, near('retir\\w*|closures?|clos(e|ing)|shut ?downs?', 'nuclear (power |generating )?(plants?|units?|stations?|facilit(y|ies))|reactors?', 50),
    /\bzero[- ]emissions? credits?\b/i, /\bZECs?\b/, /\bexisting (nuclear|plants?|reactors?|facilit)/i,
  ] },
  { id: 'loads', label: 'Data centers and large loads', re: [
    /\bdata cent(er|re)s?\b/i, /\blarge (electric(ity)? |energy |power )?(loads?|customers?|users?)\b/i, /\bco-?locat\w*/i,
    /\bbehind[- ]the[- ]meter\b/i, /\bhyperscal\w*/i, /\bmicrogrids?\b/i, /\bindustrial (heat|steam|customers?|users?)\b/i,
    /\bprocess heat\b/i, /\bartificial intelligence\b/i,
  ] },
  { id: 'fusion', label: 'Fusion', re: [/\bfusion\b/i] },
  { id: 'safety', label: 'Safety and emergency planning', re: [
    /\bemergenc(y|ies)\b/i, /\bevacuat\w*/i, /\bsafety\b/i, /\b(nuclear|physical|site|plant|facility) security\b/i,
    /\bradiological\b/i, /\bradiation\b/i, /\bpotassium iodide\b/i, /\bincidents?\b/i, /\baccidents?\b/i,
    /\btransport(ation)? of (nuclear|radioactive|spent|used|high-level|waste)/i, /\bshipments? of\b/i, /\bfirst responders?\b/i,
  ] },
  { id: 'resolution', label: 'Resolutions', re: [] },
  { id: 'general', label: 'Nuclear energy, general', re: [] },
];
export const TOPIC_LABEL = Object.fromEntries(TOPICS.map(t => [t.id, t.label]));

const RESOLUTION = /resolution|memorial|concurrent|proclamation|citation|commendation/i;
export function isResolution(classification = [], number = '') {
  const c = (Array.isArray(classification) ? classification : [classification]).join(' ');
  if (c) return RESOLUTION.test(c) && !/\bbill\b/i.test(c);
  return /^[A-Z]*(R|M)\d/.test(String(number).toUpperCase().replace(/\s+/g, ''));
}

export function strip(text) {
  let t = ' ' + String(text || '') + ' ';
  for (const re of EXCLUDE) t = t.replace(re, ' ');
  return t;
}

const joined = (title, desc) => (desc && desc !== title ? `${title}. ${desc}` : String(title || ''));

export function isNuclear(title, desc = '') {
  const t = strip(joined(title, desc));
  return CORE.some(re => re.test(t));
}

export function topicsOf({ title, desc = '', resolution = false }) {
  let t = strip(joined(title, desc));
  for (const re of TOPIC_NOISE) t = t.replace(re, ' ');
  const out = [];
  for (const topic of TOPICS) {
    if (topic.id === 'resolution') { if (resolution) out.push('resolution'); continue; }
    if (topic.id !== 'general' && topic.re.some(re => re.test(t))) out.push(topic.id);
  }
  if (!out.some(id => id !== 'resolution')) out.push('general');
  return out;
}

// ---- the full text

// A state budget, going by its text: long, with a dollar amount every few words. Real ones have 20 to 90 of them for every
// 10,000 characters, and no other long law read so far has 8. A budget names nuclear in a line or two out of thousands,
// and those lines are all a reader needs (excerpt in texts.mjs). A short bill can be thick with amounts and about anything.
const AMOUNT = /\$ ?\d|\b\d{1,3}(?:,\d{3})+\b/g;
export function isBudget(text) {
  const t = String(text || '');
  return t.length > 20000 && (t.match(AMOUNT) || []).length > t.length / 800;
}
// The budget itself, going by its title, for when there is only a list of titles to go by.
const BUDGET = /^(?:the )?(?:(?:general|state|omnibus|annual|\d{4}) )*(?:government )?(?:appropriations?|budget) (?:act|bill)\b|^state budget\b|\bmak(?:e|es|ing) (?:[\w-]+ ){0,6}appropriations? for (?:the )?(?:support|expenses?|maintenance|purpose|fiscal|biennium|fy)/i;
export const titledBudget = title => BUDGET.test(String(title || '').trim());

// Mentions that come along for the ride: emergency powers, insurance exclusions, hazmat lists, radiation rules.
const PASSING = [
  /\b(chemical|biological|radiological|explosive)s?\b[^.;\n]{0,80}\bnuclear\b/gi,
  /\bnuclear\b[^.;\n]{0,40}\b(biological|chemical|radiological|explosive)s?\b/gi,
  /\bnuclear (hazards?|accidents?|incidents?|reactions?|radiation|contamination|explosives?|devices?|emergenc(y|ies)|disasters?|events?|detonat\w*|material access)\b/gi,
  /\b(united states |u\.?s\.? |federal )?nuclear regulatory commission\b/gi,
  /\b(source|special|byproduct|by-product)( or special)? nuclear materials?\b/gi,
  /\bradioactive (materials?|substances?|contamination|matter|isotopes?)\b/gi,
  /\b(chemical|bio-?|shunt|batch|digester|catalytic|gasification|plasma|pyrolysis) ?reactors?\b/gi,
  /\b(capacitors?|transformers?|inductors?)[^.;\n]{0,40}\breactors?\b/gi,
];
const STRONG = [
  /\bnuclear\b/gi, /\bmicro-? ?reactors?\b/gi, /\breactors?\b/gi, /\bSMRs?\b/g, /\bfission\w*\b/gi, /\buranium\b/gi, /\bthorium\b/gi,
  /\bHALEU\b/g, /\bspent fuel\b/gi, /\b(high|low)-?level (radioactive )?waste\b/gi, /\bradioactive waste\b/gi, /\batomic energy\b/gi,
  /\bfusion (energy|power|reactors?|machines?|devices?|facilit(y|ies)|technolog(y|ies)|generation)\b/gi,
];

const ENERGYish = 'electric\\w*|power plants?|energy|generat\\w*';
const rx = (s, f = 'i') => new RegExp(s, f);
// The energy law nuclear lives under. Each hook has a weight, and a bill needs three points to go on.
const HOOKS = [
  ['definition of clean, renewable or firm energy', 3, [
    /["\u201c'\u2018](?:[\w-]+[\s-]+){0,3}(?:renewable|clean|zero[- ](?:carbon|emissions?)|carbon[- ]free|alternative|firm|base-?load|dispatchable|emissions?[- ]free|low[- ]carbon|advanced|green|reliable|sustainable)[\w\s-]{0,40}(?:energy|electric\w*|power|resources?|generation|technolog\w+|facilit\w+|fuels?)["\u201d'\u2019]\s*(?:,[^.;]{0,60},\s*)?(?:means|includes|shall mean|has the)/i,
  ]],
  ['clean or renewable energy standard', 3, [
    /\b(renewable|clean|alternative|zero[- ](emissions?|carbon)|carbon[- ]free|advanced)[\w\s-]{0,30}\b(portfolio|energy|electricity|resource) (portfolio )?standards?\b/i, /\bportfolio standards?\b/i,
    /\b(100|one hundred) ?(%|percent) (clean|renewable|carbon[- ]free|zero)/i, /\b(renewable|clean) energy (goals?|targets?|requirements?|credits?|certificates?)\b/i,
  ]],
  ['resource planning or procurement', 2, [
    /\bintegrated resource plan\w*/i, /\bresource adequacy\b/i, /\ball[- ]source (solicitation|procurement|request)/i, /\bfirm (capacity|power|generation|energy|resources?)\b/i,
    /\bbase-?load\b/i, /\bdispatchable\b/i, /\blong[- ]term (energy|power|capacity) (contracts?|procurement)\b/i, /\bcapacity (market|expansion|procurement)\b/i,
  ]],
  ['siting or a certificate for power plants', 3, [
    rx(`\\bcertificates? of [\\w\\s,]{0,50}(convenience|compatibility|need|approval|compliance)[^.]{0,220}\\b(generating|generation|power plant|energy facilit)`),
    /\b(energy|generating|electric\w*|power plant) (facility |plant |generation )?siting\b/i, /\bsiting (council|board|authority|act|permit)\b/i,
    rx(`\\b(moratori\\w+|prohibit\\w*)[^.;]{0,140}\\b(construct\\w*|siting|approv\\w*|permit\\w*)[^.;]{0,80}\\b(power plants?|generating (facilit\\w+|plants?|units?)|electric generation)`),
  ]],
  ['data centers and large loads', 3, [
    rx(`\\bdata cent(er|re)s?\\b[^.]{0,400}\\b(${ENERGYish}|utilit\\w+|load|grid)`), rx(`\\b(${ENERGYish}|utilit\\w+|load|grid)\\b[^.]{0,400}\\bdata cent(er|re)s?\\b`),
    /\blarge[- ](electric |energy |power )?(load|energy[- ]use|electricity user|power user)\w*\b/i, /\bhyperscal\w*/i,
  ]],
  ['cost recovery for new plants', 3, [
    /\bconstruction work in progress\b/i, /\bCWIP\b/, /\bbaseload (cost )?review\b/i, /\b(advance|early|interim|preconstruction|pre-construction)[\w\s-]{0,20}(cost|costs|recovery)\b[^.]{0,120}\b(plant|generat|facility|utility)/i,
    /\bsecuriti[sz]\w*\b[^.]{0,160}\b(utilit\w+|electric|generat)/i, /\bstranded (costs?|assets?)\b/i,
  ]],
  ['taxes on power plants', 2, [
    rx('\\b(property tax\\w*|ad valorem|assess\\w*|abatement|exempt\\w*|in lieu of tax\\w*|excise|gross receipts|sales (and|or) use tax\\w*)\\b[^.]{0,200}\\b(electric(ity)? generat\\w*|power plants?|generating (facilit\\w+|plants?|units?)|generation facilit\\w+)'),
    rx('\\b(electric(ity)? generat\\w*|power plants?|generating (facilit\\w+|plants?|units?)|generation facilit\\w+)\\b[^.]{0,200}\\b(property tax\\w*|ad valorem|abatement|in lieu of tax\\w*|excise|gross receipts)'),
    /\bgeneration tax\b/i,
  ]],
  ['who may own or build power plants', 2, [
    /\b(own|owns|owned|construct|build|acquire|operate)\b[^.;]{0,60}\b(electric )?generat(ing|ion) (assets?|facilit\w+|units?|plants?|resources?|capacity)\b/i,
    /\bpower purchase agreements?\b/i, /\b(power|energy) authority\b/i, /\bmunicipal (electric|power)\b/i,
  ]],
  ['radiation and radioactive material rules', 2, [
    /\bradioactive\b/i, /\bradiation (control|protection|safety)\b/i, /\bagreement state\b/i, /\bradiological\b/i,
  ]],
  // a carbon price raises what a reactor's power is worth, and leaving a carbon market lowers it
  ['a price or cap on carbon', 3, [
    /\bRGGI\b/, /\bregional greenhouse gas initiative\b/i, /\bcap[- ]and[- ](trade|invest|reduce)\b/i, /\bcarbon (tax(es)?|price|pricing|fees?|market|allowances?)\b/i,
    /\b(greenhouse gas|emissions?|carbon dioxide|CO2) (allowances?|trading|auctions?)\b/i,
  ]],
  ['cooling water', 2, [/\bonce[- ]through cooling\b/i, /\bthermal (discharge|effluent)s?\b/i, /\bcooling water intake\b/i]],
  ['power plants in general', 1, [
    /\b(electric|electricity|power|energy) generat(ion|ing) (facilit\w+|plants?|units?|stations?|resources?|capacity|technolog\w+)\b/i, /\bpower plants?\b/i,
  ]],
  ['behind the meter and co-located power', 2, [/\bbehind[- ]the[- ]meter\b/i, /\bco-?locat\w+ (load|generat\w+|facilit\w+|customer)/i, /\bmicro-?grids?\b/i, /\bself[- ]generat\w+\b/i]],
  ['state energy plan or office', 1, [/\bstate energy (plan|policy|strategy|office|program)\b/i, /\benergy (policy|master|strategic) plan\b/i, /\bdepartment of energy\b/i, /\benergy (task force|council|study)\b/i]],
];
export const HOOK_NAMES = HOOKS.map(h => h[0]);

// Is the bill about electricity at all? Drafters can write a clean energy definition or a cost recovery ban
// without a single phrase the hooks know ("steam-electric units commissioned after 2030", "generators that emit
// no greenhouse gases"). They can't write one without the vocabulary of power, so any bill using enough of it
// goes to Claude for a look. Each entry counts once. GEN marks the ones about making power, not just using it.
const ELECTRIC = [
  ['GEN', /\b(electric|electricity|power|energy|thermal|steam|nuclear|clean|dispatchable|non-?intermittent)[\w\s-]{0,24}\b(generat(ion|ing|ors?)|generat(ing|ion) (units?|stations?|facilit\w+|plants?|technolog\w+|resources?|methods?|sources?))\b/i],
  ['GEN', /\bgenerat(ing|ion) (units?|stations?|facilit\w+|plants?|technolog\w+|resources?|methods?|assets?|capacity|sources?)\b/i],
  ['GEN', /\bpower (plants?|generation|producers?|suppl(y|ies|ier|iers))\b/i],
  ['GEN', /\b(emits?|emitting|emissions? of) (no|zero|little)?[\w\s-]{0,30}(carbon|greenhouse)/i],
  ['GEN', /\b(clean|renewable|low[- ]carbon|zero[- ]carbon|carbon[- ]free|zero[- ]emissions?|firm|dispatchable) (energy|power|electricity|generat\w+|resources?|capacity)\b/i],
  ['GEN', /\bcapacity (value|payments?|accreditation|markets?|credits?|resources?)\b/i],
  ['GEN', /\bgenerators?\b[^.;]{0,200}\b(commission|grid|output|megawatt|electric\w*|energy|capacity|carbon|dispatch\w*)\b|\b(commission|grid|electric\w*|energy|capacity|carbon)\b[^.;]{0,200}\bgenerators?\b/i],
  ['GEN', /\b(clean|renewable|low[- ]carbon|zero[- ]carbon) (electricity|power|grid|energy) (program|target|goal|standard|requirement|obligation|sources?)\b/i],
  ['USE', /\belectric(al)? (utilit(y|ies)|cooperatives?|corporations?|compan(y|ies)|providers?|suppliers?|distribution|transmission|grid|power|service|load|rates?)\b/i],
  ['USE', /\belectricity\b/i], ['USE', /\b(mega|kilo|giga)watt(-hours?|s)?\b|\b\d+ ?[MGk]Wh?\b/], ['USE', /\bload[- ]serving\b/i],
  ['USE', /\b(grid|power system) (operators?|reliability|stability|access|connection)\b|\bthe (electric |power |bulk )?grid\b/i],
  ['USE', /\btransmission (lines?|systems?|networks?|organi[sz]ations?|facilit\w+|planning)\b/i], ['USE', /\bratepayers?\b|\brate ?payers?\b/i],
  ['USE', /\bpublic (utilit(y|ies)|service) commission(ers?)?\b|\b(corporation|utilities) commission\b|\bboard of public utilities\b/i],
  ['USE', /\b(interconnection|integrated resource|resource plan\w*)\b/i], ['USE', /\bretail (electric\w*|sales of electric\w*|load)\b/i],
  ['USE', /\bgreenhouse gas(es)?\b|\bcarbon dioxide\b/i], ['USE', /\benergy (facilit\w+|resources?|polic(y|ies)|projects?|sources?|infrastructure|mix)\b/i],
];
const isAbout = t => {
  let gen = 0, use = 0;
  for (const [kind, re] of ELECTRIC) if (re.test(t)) kind === 'GEN' ? gen++ : use++;
  return { gen, use };
};

// The two or three sentences a reader would want to see first: the ones densest in nuclear and power terms.
function bestSentences(t, max = 620) {
  const parts = t.replace(/\s+/g, ' ').split(/(?<=[.;:])\s+(?=[A-Z(\u201c"'\d])/).filter(x => x.length > 25);
  const scored = parts.map((x, i) => {
    const { gen, use } = isAbout(x);
    const def = /["\u201d'\u2019]?\s(means|includes|is limited to|qualif\w+ as|shall not|may not|no other)\b/i.test(x) ? 1 : 0;
    const nuc = STRONG.reduce((n, re) => n + ((x.match(re) || []).length ? 1 : 0), 0);
    return { i, x, s: nuc * 6 + gen * 2 + use + (gen || nuc ? def * 2 : 0) };
  }).filter(o => o.s > 1).sort((a, b) => b.s - a.s || a.i - b.i);
  const keep = [];
  let used = 0;
  for (const o of scored) {
    if (keep.some(k => k.x === o.x)) continue;
    const len = Math.min(o.x.length, 340);
    if (used + len > max && keep.length) continue;
    keep.push(o); used += len;
    if (keep.length >= 3 || used >= max) break;
  }
  return keep.sort((a, b) => a.i - b.i).map(o => (o.x.length > 340 ? o.x.slice(0, 337).replace(/\s+\S*$/, '') + ' ...' : o.x));
}

function around(t, at, len, pad = 130) {
  let a = Math.max(0, at - pad), b = Math.min(t.length, at + len + pad);
  while (a > 0 && /\S/.test(t[a - 1]) && at - a < pad + 20) a--;
  while (b < t.length && /\S/.test(t[b]) && b - at - len < pad + 20) b++;
  return (a > 0 ? '... ' : '') + t.slice(a, b).replace(/\s+/g, ' ').trim() + (b < t.length ? ' ...' : '');
}

// What a bill's full text has in it: nuc (mentions that count), weak (passing ones), score (energy hooks), whether it is
// a budget, and the passages that show it, at most three.
export function scanText(text) {
  const t = strip(text);
  let weak = 0;
  let rest = t;
  for (const re of PASSING) rest = rest.replace(re, m => { weak++; return ' '.repeat(m.length); });
  let nuc = 0;
  const spots = [];
  const terms = {};
  for (const re of STRONG) {
    for (const m of rest.matchAll(re)) {
      nuc++;
      const k = m[0].toLowerCase().replace(/s$/, '');
      terms[k] = (terms[k] || 0) + 1;
      if (!spots.some(s => Math.abs(s - m.index) < 260)) spots.push(m.index);
    }
  }
  const snips = spots.slice(0, 3).map(i => around(rest, i, 10));
  let score = 0;
  const hooks = [];
  for (const [name, weight, res] of HOOKS) {
    let hit = null;
    for (const re of res) { hit = re.exec(t); if (hit) break; }
    if (!hit) continue;
    score += weight;
    hooks.push({ name, weight, at: hit.index, len: Math.min(hit[0].length, 160) });
  }
  const about = isAbout(t);
  const lines = snips.length ? snips : bestSentences(t);
  if (!lines.length) for (const h of [...hooks].sort((a, b) => b.weight - a.weight).slice(0, 2)) lines.push(around(t, h.at, h.len, 110));
  return { nuc, weak, terms, score, hooks: hooks.map(h => h.name), gen: about.gen, use: about.use, budget: isBudget(t), snips: lines };
}

// Where a bill goes: 'read' (Claude reads the text), 'triage' (Claude looks at the title and passages first), or null.
// p orders the queue, 1 first. brief says the scan was of an official summary, not the bill: a summary leaves things
// out, so less is enough.
export function route({ title, desc = '', scan = null, brief = !scan }) {
  if (isNuclear(title, desc)) return { to: 'read', p: 1, why: 'its title or summary names nuclear' };
  const s = scan || scanText(joined(title, desc));   // no text to be had: the title and summary have to do
  if (scan && s.budget) return s.nuc ? { to: 'read', p: 2, why: `it is a state budget, and its text mentions nuclear ${s.nuc === 1 ? 'once' : `${s.nuc} times`}` } : null;
  if (s.nuc >= 3) return { to: 'read', p: 2, why: `its text mentions nuclear ${s.nuc} times` };
  if (s.nuc >= 1) return { to: 'triage', p: 3, why: 'its text mentions nuclear' };
  const enough = brief ? s.score >= 1 || s.gen >= 1 || s.use >= 2 : s.score >= 3 || (s.gen >= 1 && s.gen + s.use >= 2) || s.gen >= 2;
  if (enough) return { to: 'triage', p: 4, why: s.hooks.slice(0, 3).join(', ') || 'it is about electric power' };
  if (brief && s.weak) return { to: 'triage', p: 4, why: 'its summary mentions radiation' };
  return null;
}
