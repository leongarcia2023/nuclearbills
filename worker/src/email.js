// The two emails: the confirmation link, and the morning (or Monday) note. Plain text first. The HTML says the same
// thing with a little type.

export const STAGE_LABEL = {
  prefiled: 'Prefiled', introduced: 'Introduced', passed_one: 'Passed one chamber', passed_both: 'Passed both chambers',
  enacted: 'Enacted', vetoed: 'Vetoed', failed: 'Failed', died: 'Died at adjournment',
};
export const stageLabel = (stage, res) => (stage === 'enacted' && res ? 'Adopted' : STAGE_LABEL[stage] || stage);
const EFFECT = { helps: 'helps nuclear', hurts: 'hurts nuclear', mixed: 'cuts both ways' };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = d => (d ? `${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${Number(d.slice(8, 10))}` : '');
const long = d => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
const clock = at => { const m = /T(\d\d):(\d\d)/.exec(at || ''); if (!m || m[1] === '00') return ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clip = (s, n) => (s.length > n ? s.slice(0, n - 3).replace(/\s+\S*$/, '') + '...' : s);
const joinAnd = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const listOf = (items, max = 6) => (items.length <= max ? joinAnd(items) : `${items.slice(0, max).join(', ')} and ${items.length - max} more`);

const FONT = "Georgia, 'Times New Roman', serif";
const INK = '#22222A', NAVY = '#1A2A4A', MUTED = '#5A5C6B';

// The site's icon, five stripes. Drawn as table rows, not a picture, so it shows where images are turned off.
const MARK = `<table role="presentation" aria-hidden="true" width="40" cellpadding="0" cellspacing="0" border="0" style="width:40px;border-collapse:collapse;margin:0 0 22px">` +
  ['#E0A23C', '#1FA89C', '#C65A2E', '#6A4C93', '#3D6B9E'].map(c => `<tr><td width="40" height="8" bgcolor="${c}" style="width:40px;height:8px;line-height:8px;font-size:0;mso-line-height-rule:exactly;padding:0;background-color:${c}">&nbsp;</td></tr>`).join('') + `</table>`;

const page = body => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>` +
  `<body style="margin:0;padding:0;background:#ffffff"><div style="max-width:600px;margin:0 auto;padding:24px 20px;font-family:${FONT};font-size:16px;line-height:1.5;color:${INK}">${MARK}${body}</div></body></html>`;
const button = (href, label) => `<p style="margin:22px 0"><a href="${esc(href)}" style="display:inline-block;padding:10px 18px;border:2px solid ${NAVY};background:${NAVY};color:#ffffff;text-decoration:none;font-family:${FONT};font-size:16px">${esc(label)}</a></p>`;

export function confirmEmail({ link, items, states, everywhere, frequency }) {
  const when = frequency === 'weekly' ? 'a Monday email whenever' : 'an email on any morning';
  const where = everywhere ? 'any state' : listOf(states);
  const lines = [];
  if (items.length) lines.push(`Confirm and you'll get ${when} one of these bills moves: ${listOf(items)}.`);
  if (where) lines.push(`${items.length ? "You'll also hear" : "Confirm and you'll hear"} about new nuclear bills and new nuclear laws in ${where}.`);
  const subject = 'Confirm your nuclear bill alerts';
  const ignore = "The link works for 48 hours. If you didn't ask for this, ignore this email and nothing more will come.";
  return {
    subject,
    text: [...lines, '', `Confirm: ${link}`, '', ignore, '', 'leonmgarcia.com/nuclearbills'].join('\n'),
    html: page(lines.map(l => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('') + button(link, 'Confirm') +
      `<p style="margin:0 0 12px;color:${MUTED};font-size:14px">${ignore}</p>` +
      `<p style="margin:18px 0 0;color:${MUTED};font-size:14px"><a href="https://leonmgarcia.com/nuclearbills/" style="color:${MUTED}">leonmgarcia.com/nuclearbills</a></p>`),
  };
}

// Several days of events for one bill become one entry: every new action, and the stage it ended at.
export function merge(events) {
  const byBill = new Map();
  for (const e of [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.eid || 0) - (b.eid || 0)))) {
    const cur = byBill.get(e.id);
    if (!cur) { byBill.set(e.id, { ...e, acts: [...(e.acts || [])] }); continue; }
    const seen = new Set(cur.acts.map(a => a.d + a.a));
    const acts = [...(e.acts || []).filter(a => !seen.has(a.d + a.a)), ...cur.acts].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
    byBill.set(e.id, { ...cur, ...e, kind: cur.kind === 'new' ? 'new' : e.kind, was: cur.was || e.was, text: e.text || cur.text, hear: e.hear || cur.hear, acts });
  }
  for (const e of byBill.values()) if (e.was === e.stage || e.kind === 'new') delete e.was;
  return [...byBill.values()].sort((a, b) => (b.i || 0) - (a.i || 0) || (a.st < b.st ? -1 : a.st > b.st ? 1 : 0));
}

export function digestEmail({ date, site, manageLink, tracked, fresh, laws = [], weekly, stateNames }) {
  const bill = e => ({
    head: `${e.st} ${e.num}`, stage: stageLabel(e.stage, e.res) + (e.was ? `, was ${stageLabel(e.was, e.res).toLowerCase()}` : ''),
    say: e.h || e.title, title: e.h ? e.title : '', effect: e.h && EFFECT[e.e] ? EFFECT[e.e] : '',
    acts: (e.acts || []).slice(0, weekly ? 8 : 5), text: e.text && e.kind !== 'new' ? `New text: ${e.text}` : '',
    hear: e.hear ? `Hearing ${short(e.hear.at)}${clock(e.hear.at) && !e.hear.day ? ` at ${clock(e.hear.at)}` : ''}: ${e.hear.what}${e.hear.where ? `, ${e.hear.where}` : ''}` : '',
    link: `${site}#${e.id}`, page: e.page,
  });
  // A bill about nuclear gets a full entry. One that only affects nuclear, such as a data center bill, gets a line.
  const about = fresh.filter(e => e.tier !== 'indirect'), around = fresh.filter(e => e.tier === 'indirect');
  const T = tracked.map(bill), F = fresh.map(bill), A = about.map(bill), L = laws.map(bill);
  const names = list => [...new Set(list.map(e => stateNames[e.st] || e.st))];
  let subject;
  if (T.length === 1 && !F.length && !L.length) subject = clip(`${T[0].head}: ${T[0].acts[0]?.a || T[0].hear || T[0].stage}`, 90);
  else if (T.length && !F.length && !L.length) subject = `${T.length} of your nuclear bills moved`;
  else if (L.length && !T.length && !F.length) subject = L.length === 1 ? clip(`New nuclear law in ${names(laws)[0]}: ${L[0].say}`, 90) : `${L.length} new nuclear laws in ${listOf(names(laws), 3)}`;
  else if (!T.length && !L.length && F.length === 1) subject = clip(`New ${A.length ? 'nuclear bill' : 'bill that affects nuclear'} in ${names(fresh)[0]}: ${F[0].say}`, 90);
  else if (!T.length && !L.length && A.length && around.length) subject = `${A.length} new nuclear bill${A.length > 1 ? 's' : ''} and ${around.length} that affect${around.length > 1 ? '' : 's'} nuclear`;
  else if (!T.length && !L.length) subject = `${F.length} new ${A.length ? 'nuclear bills' : 'bills that affect nuclear'} in ${listOf(names(fresh), 3)}`;
  else subject = `Nuclear bills: ${[T.length && `${T.length} moved`, F.length && `${F.length} new`, L.length && `${L.length} signed into law`].filter(Boolean).join(', ')}`;
  if (weekly) subject = `This week: ${/^[A-Z][a-z]/.test(subject) ? subject[0].toLowerCase() + subject.slice(1) : subject}`;

  const heading = `${weekly ? 'The week in nuclear bills' : 'Nuclear bills'}, ${long(date)}`;
  const text = [heading, ''];
  const html = [`<p style="margin:0 0 18px;color:${MUTED};font-size:14px">${esc(heading)}</p>`];
  const label = name => `<p style="margin:22px 0 8px;color:${NAVY};font-size:13px;letter-spacing:.08em;text-transform:uppercase">${esc(name)}</p>`;
  const section = (name, items) => {
    if (!items.length) return;
    text.push(name.toUpperCase(), '');
    html.push(label(name));
    for (const b of items) {
      text.push(`${b.head}  (${b.stage})`, b.say + (b.effect ? ` (${b.effect})` : ''), ...(b.title ? [`Title: ${clip(b.title, 240)}`] : []), ...(b.hear ? [b.hear] : []), ...(b.text ? [b.text] : []), ...b.acts.map(a => `${short(a.d)}: ${a.a}`), b.link, '');
      html.push(
        `<div style="margin:0 0 18px;padding:0 0 14px;border-bottom:1px solid #D9D9DE">` +
        `<p style="margin:0;font-size:17px;color:${NAVY}"><a href="${esc(b.link)}" style="color:${NAVY};text-decoration:none">${esc(b.head)}</a>` +
        ` <span style="font-size:13px;color:${MUTED};border:1px solid #9AA3B8;padding:1px 6px;margin-left:6px">${esc(b.stage)}</span></p>` +
        `<p style="margin:4px 0 6px">${esc(b.say)}${b.effect ? ` <span style="color:${MUTED};font-size:14px;white-space:nowrap">(${b.effect})</span>` : ''}</p>` +
        (b.title ? `<p style="margin:0 0 6px;color:${MUTED};font-size:14px">${esc(clip(b.title, 240))}</p>` : '') +
        (b.hear ? `<p style="margin:0 0 6px;font-size:15px;color:${NAVY}">${esc(b.hear)}</p>` : '') + (b.text ? `<p style="margin:0 0 6px;font-size:15px">${esc(b.text)}</p>` : '') +
        b.acts.map(a => `<p style="margin:0 0 2px;font-size:15px"><span style="color:${MUTED};display:inline-block;min-width:56px">${esc(short(a.d))}</span> ${esc(a.a)}</p>`).join('') +
        `<p style="margin:8px 0 0;font-size:14px"><a href="${esc(b.link)}" style="color:${NAVY}">On the tracker</a>` +
        (b.page ? ` <span style="color:${MUTED}">|</span> <a href="${esc(b.page)}" style="color:${NAVY}">Legislature's page</a>` : '') + `</p></div>`,
      );
    }
  };
  section('Bills you follow', T);
  section('Signed into law', L);
  section('New bills about nuclear', A);
  if (around.length) {
    const lines = around.filter(e => e.i !== 1), quiet = around.length - lines.length;      // those with little at stake are only counted
    text.push('NEW BILLS THAT AFFECT NUCLEAR', '');
    html.push(label('New bills that affect nuclear'));
    for (const name of names(lines).sort()) {
      text.push(name);
      html.push(`<p style="margin:14px 0 4px;font-size:15px;color:${MUTED}">${esc(name)}</p>`);
      for (const e of lines.filter(e => (stateNames[e.st] || e.st) === name)) {
        const b = bill(e), more = [b.effect, ['prefiled', 'introduced'].includes(e.stage) ? '' : b.stage.toLowerCase()].filter(Boolean).join(', ');
        text.push(`  ${e.num}: ${clip(b.say, 200)}${more ? ` (${more})` : ''}`, `  ${b.link}`);
        html.push(`<p style="margin:0 0 6px;font-size:15px"><a href="${esc(b.link)}" style="color:${NAVY};white-space:nowrap">${esc(e.num)}</a> ${esc(clip(b.say, 200))}${more ? ` <span style="color:${MUTED};font-size:14px;white-space:nowrap">(${esc(more)})</span>` : ''}</p>`);
      }
      text.push('');
    }
    if (quiet) {
      const say = `${quiet}${lines.length ? ' more' : ''} with little at stake ${quiet > 1 ? 'are' : 'is'} on the tracker`;
      text.push(`${say}: ${site}`, '');
      html.push(`<p style="margin:14px 0 6px;font-size:15px;color:${MUTED}"><a href="${esc(site)}" style="color:${MUTED}">${esc(say)}</a></p>`);
    }
  }
  const why = 'You get this because you asked for it at leonmgarcia.com/nuclearbills. The one-line summaries are written by Claude, an AI model, from each bill\'s text. Check the text before relying on one.';
  text.push(`Change what you follow, or stop these emails: ${manageLink}`, '', why);
  html.push(
    `<p style="margin:26px 0 6px;color:${MUTED};font-size:14px"><a href="${esc(manageLink)}" style="color:${MUTED}">Change what you follow, or stop these emails</a></p>` +
    `<p style="margin:0;color:${MUTED};font-size:13px">${esc(why).replace('leonmgarcia.com/nuclearbills', `<a href="${esc(site)}" style="color:${MUTED}">leonmgarcia.com/nuclearbills</a>`)}</p>`,
  );
  return { subject, text: text.join('\n'), html: page(html.join('')) };
}
