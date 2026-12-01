import { parseBookMetadata, parseBookSections } from './readiness.js';
import { suggestReadingDays } from './suggested-days.js';
import { createScriptureLoader, splitScriptureReferences } from './scripture.js';

const make = (tag, text, parent, className) => {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (className) node.className = className;
  if (parent) parent.append(node);
  return node;
};

// Normalize legacy ALL-CAPS titles only in the reader; never rewrite stored text.
export function readerTitle(value) {
  const title = String(value || '').trim();
  if (!title || title !== title.toUpperCase() || !/[A-Z]/.test(title)) return title;
  const minor = new Set(['a','an','and','as','at','but','by','for','from','in','into','nor','of','on','or','over','the','to','with','yet']);
  return title.toLowerCase().split(/(\s+)/).map((part, i, all) => {
    if (!part.trim()) return part;
    const word = part.replace(/^[^a-z]+|[^a-z]+$/g, '');
    if (minor.has(word) && i !== 0 && i !== all.length - 1) return part;
    return part.replace(/[a-z]/, c => c.toUpperCase());
  }).join('');
}

const iconPaths = {
  'Devotional Thought': ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20','M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z'],
  'Reflection Questions': ['M8 10h.01','M12 10h.01','M16 10h.01','M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8A8.5 8.5 0 0 1 12.5 3h.5a8.48 8.48 0 0 1 8 8v.5Z'],
  'Application': ['M9 11l3 3L22 4','M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'],
  'Prayer': ['M8 13.5 5.5 11 3 13.5V21h5l4-4','M16 13.5l2.5-2.5 2.5 2.5V21h-5l-4-4','M8 13.5V5a2 2 0 0 1 4 0v7','M12 12V3a2 2 0 0 1 4 0v10.5','M8 13.5 12 17l4-3.5']
};
function sectionIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.6','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(key,value);
  for (const d of iconPaths[name] || []) {
    const path = document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',d); svg.append(path);
  }
  return svg;
}

async function loadOwnedLessons(client, userId) {
  const { count, error } = await client.from('devotional_lessons')
    .select('id', { head: true, count: 'exact' }).eq('user_id', userId);
  if (error) throw error;
  if (count === null) throw new Error('Unable to verify lesson count.');
  const lessons = [];
  for (let i = 0; i < count; i += 200) {
    const page = await client.from('devotional_lessons')
      .select('id,title,scripture_ref,key_verse,key_verse_ref,raw_text,series_name,series_order,created_at')
      .eq('user_id', userId).order('created_at', { ascending: true })
      .order('id', { ascending: true }).range(i, i + 199);
    if (page.error) throw page.error;
    lessons.push(...(page.data || []));
  }
  if (lessons.length !== count || new Set(lessons.map(x => x.id)).size !== count)
    throw new Error('Lesson collection changed during loading. Please retry.');
  return lessons;
}

// Use a fixed 365-day book calendar so March through December stay in place in leap years.
const bookDateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const formatBookDay = day => bookDateFormat.format(new Date(Date.UTC(2025, 0, day)));

export function buildReaderOrder(lessons, today = new Date()) {
  const days = suggestReadingDays(lessons);
  const entries = lessons.map(lesson => ({ lesson, suggestion: days.get(String(lesson.id)) ?? null }))
    .sort((a,b) => (a.suggestion?.day ?? Infinity) - (b.suggestion?.day ?? Infinity));
  // An empty day (including leap day) does not silently jump forward into the book.
  const todayDay = today.getMonth() === 1 && today.getDate() === 29 ? null :
    1 + (Date.UTC(2025, today.getMonth(), today.getDate()) - Date.UTC(2025, 0, 1)) / 86400000;
  const match = entries.findIndex(entry => entry.suggestion?.day === todayDay);
  return { entries, initialIndex: match < 0 ? 0 : match };
}

const css = `
.reader-preview { position:fixed; inset:0; z-index:21000; overflow:auto; background:#f2ece0; color:#1e1a12; font-family:'Karla',sans-serif; }
.reader-preview * { box-sizing:border-box; }
.reader-preview .reader-top { max-width:760px; margin:auto; padding:18px 22px; display:flex; justify-content:space-between; align-items:center; gap:12px; border-bottom:1px solid #ddd5be; }
.reader-preview button,.reader-preview select { font:inherit; background:#faf6ee; color:#4a4030; border:1px solid #ddd5be; border-radius:4px; padding:10px 12px; cursor:pointer; }
.reader-preview button:disabled { opacity:.35; cursor:default; }
.reader-preview .reader-page { max-width:680px; margin:0 auto; padding:34px 26px 90px; }
.reader-preview .reader-kicker { font-size:11px; letter-spacing:.18em; text-transform:uppercase; color:#b07d2a; text-align:center; }
.reader-preview h1 { font:400 clamp(39px,8vw,64px)/1.07 'Cormorant Garamond',Georgia,serif; text-align:center; margin:16px 0; }
.reader-preview .reader-title-mark { color:#43331f; font:600 clamp(24px,6vw,34px)/1 'Cormorant Garamond',Georgia,serif; white-space:nowrap; }
.reader-preview .reader-ref { color:#7a6e58; text-align:center; margin-bottom:32px; }
.reader-preview .reader-ref-list { display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:6px 9px; }
.reader-preview button.reader-ref-link { background:transparent; border:0; padding:5px 4px; min-height:36px; color:#6f491d; text-decoration:underline; text-underline-offset:3px; }
.reader-preview button.reader-ref-link:hover { color:#3e2712; background:#ebe1cc; }
.reader-preview button.reader-ref-link:focus-visible { outline:2px solid #885d26; outline-offset:2px; }
.reader-preview .scripture-dialog { width:min(620px,calc(100% - 28px)); max-width:none; max-height:88vh; max-height:88dvh; padding:0; margin:auto; color:#251e15; background:#faf6ee; border:1px solid #d6c6a4; border-radius:13px; box-shadow:0 20px 65px #251b1155; }
.reader-preview .scripture-dialog[open] { display:flex; flex-direction:column; overflow:hidden; }
.reader-preview .scripture-dialog::backdrop { background:#241b12a6; }
.reader-preview .scripture-head { flex:none; display:flex; justify-content:space-between; align-items:flex-start; gap:12px; padding:18px 21px; border-bottom:1px solid #e4d9c3; }
.reader-preview .scripture-head h2 { display:block; margin:3px 0 0; font-size:clamp(24px,6vw,32px); }
.reader-preview .scripture-version { color:#75531f; font-size:11px; letter-spacing:.12em; text-transform:uppercase; }
.reader-preview .scripture-body { overflow:auto; overscroll-behavior:contain; min-height:0; padding:12px 21px 17px; }
.reader-preview .scripture-body p { margin:10px 0; font-size:16px; line-height:1.65; }
.reader-preview .scripture-body h3 { margin:14px 0 6px; font-size:16px; }
.reader-preview .scripture-body sup { color:#805821; font-weight:700; margin-right:6px; }
.reader-preview .scripture-foot { flex:none; padding:12px 21px; border-top:1px solid #e4d9c3; }
.reader-preview .scripture-foot a { color:#6f491d; font-size:13px; }
.reader-preview .reader-verse { padding:23px 20px; margin:0 0 35px; border-top:1px solid #d6c6a4; border-bottom:1px solid #d6c6a4; text-align:center; font:italic 400 26px/1.35 'Cormorant Garamond',Georgia,serif; }
.reader-preview .reader-verse small { display:block; font:12px/1.6 'Karla',sans-serif; color:#7a6e58; margin-top:10px; }
.reader-preview h2 { font:500 29px 'Cormorant Garamond',Georgia,serif; margin:24px 0 12px; display:flex; align-items:center; gap:12px; line-height:1.2; }
.reader-preview h2 svg { color:#b07d2a; flex:0 0 24px; width:24px; height:24px; align-self:center; }
.reader-preview .reader-prose p { font-size:17px; line-height:1.73; margin:0 0 16px; white-space:pre-wrap; }\n.reader-preview .reader-prose p:last-child { margin-bottom:0; }\n.reader-preview .reader-prose ul { padding-left:24px; margin:6px 0 16px; font-size:17px; line-height:1.73; }\n.reader-preview .reader-prose ul li { padding-left:2px; margin-bottom:3px; }
.reader-preview ol { padding-left:23px; font-size:16px; line-height:1.73; }
.reader-preview ol li { padding-left:2px; margin-bottom:14px; }
.reader-preview .reader-divider { height:1px; background:#ddd5be; margin:30px 0 0; }
.reader-preview .reader-nav { display:flex; justify-content:space-between; gap:12px; border-top:1px solid #ddd5be; margin-top:45px; padding-top:24px; }
.reader-preview .reader-preview-banner { background:#e9dfc9; padding:12px 20px; text-align:center; font-size:12px; line-height:1.6; color:#4a4030; }
.reader-preview .reader-select { max-width:100%; min-width:0; }
@media (max-width:480px) { .reader-preview .reader-page { padding:26px 22px 80px; } .reader-preview .reader-top { flex-wrap:wrap; } .reader-preview .reader-prose p { font-size:16px; } }
`;

function addParagraphs(parent, value) {
  const holder = make('div', null, parent, 'reader-prose');
  const lines = String(value || '').replace(/[🌅🌄🌞☀️]/gu, '').split(/\r?\n/);
  let paragraph = [];
  let list = null;
  const flush = () => {
    if (paragraph.length) {
      make('p', paragraph.join(' ').trim(), holder);
      paragraph = [];
    }
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const bullet = line.match(/^(?:[*-]|•)\s+(.+)$/);
    if (bullet) {
      if (paragraph.length) flush();
      if (!list) list = make('ul', null, holder);
      make('li', bullet[1], list);
    } else {
      if (list) list = null;
      paragraph.push(line);
    }
  }
  flush();
}

const loadScripture = createScriptureLoader();

function createScriptureDialog(root) {
  const dialog = make('dialog', null, root, 'scripture-dialog');
  const titleId = 'devobaseScriptureTitle';
  dialog.setAttribute('aria-labelledby', titleId);
  const header = make('div', null, dialog, 'scripture-head');
  const heading = make('div', null, header);
  make('div', 'Berean Standard Bible (BSB)', heading, 'scripture-version');
  const title = make('h2', null, heading);
  title.id = titleId;
  const close = make('button', 'Close', header);
  close.type = 'button';
  close.autofocus = true;
  close.onclick = () => dialog.close();
  const body = make('div', null, dialog, 'scripture-body');
  body.tabIndex = 0;
  body.setAttribute('aria-label', 'Passage text');
  const footer = make('div', null, dialog, 'scripture-foot');
  const other = make('a', 'Read on Bible Gateway ↗', footer);
  other.target = '_blank';
  other.rel = 'noopener noreferrer';
  let request = 0;
  let trigger;
  dialog.addEventListener('close', () => {
    if (!dialog.open && trigger?.isConnected) trigger.focus({ preventScroll: true });
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });

  async function read(ref) {
    const id = ++request;
    body.replaceChildren();
    body.scrollTop = 0;
    make('p', 'Loading passage…', body).setAttribute('role', 'status');
    try {
      const chapters = await loadScripture(ref);
      if (!dialog.open || id !== request) return;
      body.replaceChildren();
      for (const { chapter, verses } of chapters) {
        if (chapters.length > 1) make('h3', `${ref.book} ${chapter}`, body);
        for (const verse of verses) {
          const line = make('p', null, body);
          make('sup', verse.number, line);
          line.append(document.createTextNode(verse.text));
        }
      }
    } catch {
      if (!dialog.open || id !== request) return;
      body.replaceChildren();
      make('p', 'I couldn’t load this passage. Try again or open it on Bible Gateway.', body)
        .setAttribute('role', 'status');
      const retry = make('button', 'Try again', body);
      retry.type = 'button';
      retry.onclick = () => { close.focus(); void read(ref); };
    }
  }
  return (ref, button) => {
    trigger = button;
    title.textContent = ref.label;
    other.href = 'https://www.biblegateway.com/passage/?' + new URLSearchParams({ search: ref.label });
    if (!dialog.open) dialog.showModal();
    void read(ref);
  };
}

function addScriptureReferences(container, value, openReading) {
  for (const ref of splitScriptureReferences(value)) {
    if (!ref.book) { make('span', ref.label, container); continue; }
    const button = make('button', ref.label, container, 'reader-ref-link');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = () => openReading(ref, button);
  }
}

export async function mountReaderPreview({ client, userId }) {
  document.getElementById('devobaseReaderPreview')?.remove();
  const root = make('div', null, document.body, 'reader-preview');
  root.id = 'devobaseReaderPreview';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Daily Mercies devotional reader');
  make('style', css, root);
  make('div', 'PRIVATE READER EDITION · A devotional for each reading day', root, 'reader-preview-banner');
  const top = make('div', null, root, 'reader-top');
  make('div', 'Daily Mercies', top, 'reader-title-mark');
  const chooser = make('select', null, top, 'reader-select');
  chooser.setAttribute('aria-label', 'Choose a devotional');
  const page = make('main', 'Loading your devotional library…', root, 'reader-page');
  const openReading = createScriptureDialog(root);
  try {
    const lessons = await loadOwnedLessons(client, userId);
    if (!root.isConnected) return;
    if (!lessons.length) { page.textContent = 'No devotionals are saved yet.'; return; }
    const { entries, initialIndex } = buildReaderOrder(lessons);
    entries.forEach(({ lesson, suggestion }, i) => {
      const prefix = suggestion ? `Day ${suggestion.day} · ${formatBookDay(suggestion.day)}` : 'Awaiting a suggested day';
      const option = make('option', `${prefix} · ${readerTitle(lesson.title || 'Untitled')}`, chooser);
      option.value = String(i);
    });
    let position = initialIndex;
    function render() {
      const { lesson, suggestion } = entries[position];
      chooser.value = String(position);
      const meta = parseBookMetadata(lesson.raw_text);
      const sections = parseBookSections(lesson.raw_text);
      page.replaceChildren();
      make('div', suggestion
        ? `Suggested Day ${suggestion.day} · ${formatBookDay(suggestion.day)}`
        : 'Awaiting a suggested day', page, 'reader-kicker');
      make('h1', readerTitle(meta.title || lesson.title || 'Untitled'), page);
      const readings = make('div', null, page, 'reader-ref reader-ref-list');
      readings.setAttribute('role', 'group');
      readings.setAttribute('aria-label', 'Scripture readings');
      addScriptureReferences(readings, meta.scripture || lesson.scripture_ref, openReading);
      const verse = meta.keyVerse || lesson.key_verse;
      if (verse) {
        const quote = make('blockquote', '“' + verse + '”', page, 'reader-verse');
        addScriptureReferences(make('small', null, quote), meta.keyVerseRef || lesson.key_verse_ref, openReading);
      }
      const section = (heading, content, numbered = false) => {
        if (!content || (Array.isArray(content) && !content.length)) return;
        make('div', null, page, 'reader-divider');
        const headingNode = make('h2', null, page);
        headingNode.append(sectionIcon(heading));
        make('span', heading, headingNode);
        if (numbered) {
          const ol = make('ol', null, page);
          for (const question of content) make('li', question, ol);
        } else addParagraphs(page, content);
      };
      section('Devotional Thought', sections.devotional);
      section('Reflection Questions', sections.numberedQuestions, true);
      section('Application', sections.application);
      section('Prayer', sections.prayer);
      const nav = make('div', null, page, 'reader-nav');
      const prev = make('button', '← Previous', nav);
      const next = make('button', 'Next →', nav);
      prev.disabled = position === 0;
      next.disabled = position === entries.length - 1;
      prev.onclick = () => { position--; render(); root.scrollTo(0,0); };
      next.onclick = () => { position++; render(); root.scrollTo(0,0); };
    }
    chooser.onchange = () => { position = Number(chooser.value); render(); root.scrollTo(0,0); };
    render();
  } catch (err) {
    if (root.isConnected) page.textContent = 'Daily Mercies could not load: ' + (err?.message || 'Unknown error');
  }
}
