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

// Match DailyLite’s recognizable section symbols without loading an icon font.
const readerIcons = {
  'Scripture': { paths: [
    'M12 6c-2.6-2.3-6.1-2.5-9.2-1.1v13.2c3.2-1.4 6.6-1.2 9.2 1.1 2.6-2.3 6-2.5 9.2-1.1V4.9C18.1 3.5 14.6 3.7 12 6Z',
    'M12 6v13.2',
  ] },
  'Devotional Thought': { paths: [
    'M4 19.5A2.5 2.5 0 0 1 6.5 17H20',
    'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z',
  ] },
  'Reflection Questions': { paths: [
    'M5 4.5h14a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-9.5L3 21V6.5a2 2 0 0 1 2-2Z',
    'M7 9h10M7 12.5h7',
  ] },
  'Application': { paths: [
    'M9 11l3 3L22 4',
    'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  ] },
  'Prayer': { paths: [
    'M15.2 2.5a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8Z',
    'M9.2 9.1c.7-1 2.1-1.2 3-.4l2.9 2.5 3.2-2.1a1.25 1.25 0 0 1 1.4 2.1l-4.1 2.9c-.5.3-1.1.3-1.5-.1l-2-1.6-1.3 2.2 4.6 3.1c1.5 1 .8 3.3-1 3.3H5.5a1.3 1.3 0 0 1 0-2.6h5.1l-3.2-2.1c-1.2-.8-1.5-2.1-.8-3.4l2.6-3.8Z',
  ], filled: true },
};
function sectionIcon(name) {
  const icon = readerIcons[name];
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({
    viewBox: '0 0 24 24', width: '18', height: '18', class: 'reader-section-icon',
    fill: icon.filled ? 'currentColor' : 'none', stroke: icon.filled ? 'none' : 'currentColor',
    'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', focusable: 'false',
  })) svg.setAttribute(key, value);
  for (const d of icon.paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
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
  const track = make('div', null, root, 'reader-progress-track');
  track.setAttribute('aria-hidden','true');
  const progress = make('div', null, track, 'reader-progress-bar');
  const top = make('header', null, root, 'reader-top');
  const brand = make('div', null, top, 'reader-brand');
  const logo = make('img', null, brand);
  logo.src = './assets/daily-mercies.svg';
  logo.alt = '';
  make('div', 'Daily Mercies', brand, 'reader-title-mark');
  const tools = make('div', null, top, 'reader-tools');
  const buttons = [
    ['↥', 'Install Daily Mercies', 'install'],
    ['◐', 'Toggle light or dark reading', 'theme'],
  ];
  for (const [symbol, label, key] of buttons) {
    const button = make('button', symbol, tools, 'reader-tool');
    button.type = 'button';
    button.dataset.readerAction = key;
    button.title = label;
    button.setAttribute('aria-label', label);
    if (key === 'install' && (window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches)) button.hidden = true;
  }
  // Chapters sit side by side in a native horizontal pager: swipe sideways to move,
  // scroll up and down inside a chapter to read. Parallax lives in CSS (scroll-driven).
  const page = make('main', 'Loading your devotional library…', root, 'reader-page reader-deck');
  page.tabIndex = -1;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const dots = make('div', null, root, 'reader-dots');
  dots.setAttribute('aria-hidden', 'true');
  dots.hidden = true;
  let chapters = [];
  let current = 0;
  let frame = 0;
  const behavior = () => reducedMotion.matches ? 'instant' : 'smooth';
  function chapterIndex() {
    return Math.max(0, Math.min(chapters.length - 1, Math.round(page.scrollLeft / (page.clientWidth || 1))));
  }
  function updateDeck() {
    frame = 0;
    if (!root.isConnected) return;
    const room = page.scrollWidth - page.clientWidth;
    progress.style.transform = 'scaleX(' + (room > 0 ? Math.min(1, Math.max(0, page.scrollLeft / room)) : 0) + ')';
    const index = chapterIndex();
    if (index === current && dots.dataset.ready) return;
    current = index;
    dots.dataset.ready = '1';
    [...dots.children].forEach((dot, i) => dot.classList.toggle('is-current', i === index));
  }
  function scheduleDeck() {
    if (!frame) frame = requestAnimationFrame(updateDeck);
  }
  function goChapter(index) {
    if (!chapters[index]) return;
    page.scrollTo({ left: index * page.clientWidth, behavior: behavior() });
  }
  page.addEventListener('scroll', scheduleDeck, { passive: true });
  const deckResize = new ResizeObserver(() => {
    // Keep the current chapter in place when the phone rotates or the toolbar resizes.
    if (chapters.length) page.scrollTo({ left: current * page.clientWidth, behavior: 'instant' });
    scheduleDeck();
  });
  deckResize.observe(page);
  // Tap the right or left edge of a chapter to turn the page.
  page.addEventListener('click', event => {
    if (!chapters.length || event.target.closest('button, a, input, select, textarea, label')) return;
    if (!window.getSelection()?.isCollapsed) return;
    const box = page.getBoundingClientRect();
    const x = (event.clientX - box.left) / (box.width || 1);
    if (x > .8) goChapter(current + 1);
    else if (x < .2) goChapter(current - 1);
  });
  root.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.target.closest('input, select, textarea, dialog')) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); goChapter(current + 1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); goChapter(current - 1); }
  });
  // Focus moving into another chapter (keyboard or screen reader) brings it into view.
  page.addEventListener('focusin', event => {
    const index = chapters.indexOf(event.target.closest('.reader-chapter'));
    if (index >= 0 && index !== current) page.scrollTo({ left: index * page.clientWidth, behavior: 'instant' });
  });
  const cleanupDeck = new MutationObserver(() => {
    if (!root.isConnected) {
      deckResize.disconnect();
      cleanupDeck.disconnect();
      if (frame) cancelAnimationFrame(frame);
    }
  });
  cleanupDeck.observe(document.body, {childList:true});

  const picker = make('dialog', null, root, 'reader-box');
  const pickerHeading = make('h2', 'Choose a devotional', picker);
  pickerHeading.id = 'merciesPickerTitle';
  picker.setAttribute('aria-labelledby', pickerHeading.id);
  const chooser = make('select', null, picker);
  chooser.setAttribute('aria-label', 'Choose a devotional');
  chooser.autofocus = true;
  const pickerClose = make('button','Close',picker,'reader-action');
  pickerClose.type = 'button';
  pickerClose.onclick = () => picker.close();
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
    const dock = make('div', null, root, 'reader-bottom');
    const nav = make('nav', null, dock, 'reader-nav');
    nav.setAttribute('aria-label', 'Devotional entries');
    const prev = make('button', '← Previous', nav);
    const jump = make('button', null, nav, 'reader-jump');
    const next = make('button', 'Next →', nav);
    for (const button of [prev,jump,next]) button.type = 'button';
    jump.setAttribute('aria-label','Open the day picker');
    jump.setAttribute('aria-haspopup','dialog');
    jump.onclick = () => picker.showModal();
    prev.onclick = () => go(position - 1);
    next.onclick = () => go(position + 1);
    chooser.onchange = () => {
      const selected = Number(chooser.value);
      picker.close();
      go(selected);
    };
    function go(index) {
      if (index < 0 || index >= entries.length) return;
      position = index;
      render();
    }
    function render() {
      const { lesson, suggestion } = entries[position];
      chooser.value = String(position);
      const meta = parseBookMetadata(lesson.raw_text);
      const sections = parseBookSections(lesson.raw_text);
      page.replaceChildren();
      const chapter = (kind) => {
        const node = make('section', null, page, 'reader-chapter ' + kind);
        return make('div', null, node, 'reader-chapter-inner');
      };
      const coverInner = chapter('reader-cover');
      make('div', suggestion
        ? `Suggested Day ${suggestion.day} · ${formatBookDay(suggestion.day)}`
        : 'Awaiting a suggested day', coverInner, 'reader-kicker');
      make('h1', readerTitle(meta.title || lesson.title || 'Untitled'), coverInner);
      const cue = make('button', 'Swipe to begin', coverInner, 'reader-scroll-cue');
      cue.type = 'button';
      cue.onclick = () => goChapter(1);
      const scriptureInner = chapter('reader-scripture');
      make('h2', 'Today’s Scripture', scriptureInner);
      const readings = make('div', null, scriptureInner, 'reader-ref reader-ref-list');
      readings.setAttribute('role', 'group');
      readings.setAttribute('aria-label', 'Scripture readings');
      addScriptureReferences(readings, meta.scripture || lesson.scripture_ref, openReading);
      if (readings.childElementCount) readings.prepend(sectionIcon('Scripture'));
      else readings.hidden = true;
      const verse = meta.keyVerse || lesson.key_verse;
      if (verse) {
        const quote = make('blockquote', '“' + verse + '”', scriptureInner, 'reader-verse');
        addScriptureReferences(make('small', null, quote), meta.keyVerseRef || lesson.key_verse_ref, openReading);
      }
      if (!verse && !readings.childElementCount) scriptureInner.parentElement.remove();
      const section = (heading, content, numbered = false, isThought = false) => {
        if (!content || (Array.isArray(content) && !content.length)) return;
        const block = chapter(isThought ? 'reader-thought' : 'reader-meditation');
        const headingNode = make('h2', null, block);
        headingNode.append(sectionIcon(heading));
        make('span', heading, headingNode);
        if (numbered) {
          const ol = make('ol', null, block);
          for (const question of content) make('li', question, ol);
        } else addParagraphs(block, content);
      };
      section('Devotional Thought', sections.devotional, false, true);
      section('Reflection Questions', sections.numberedQuestions, true);
      section('Application', sections.application);
      section('Prayer', sections.prayer);
      const endingInner = chapter('reader-ending');
      make('h2', 'Carry His mercy into your day.', endingInner);
      if (position < entries.length - 1) {
        const advance = make('button', 'Next devotional →', endingInner, 'reader-action');
        advance.type = 'button';
        advance.onclick = () => go(position + 1);
      }
      jump.textContent = suggestion ? 'Day ' + suggestion.day : 'Choose day';
      prev.disabled = position === 0;
      next.disabled = position === entries.length - 1;
      chapters = Array.from(page.querySelectorAll('.reader-chapter'));
      dots.replaceChildren(...chapters.map(() => make('span', null, null, 'reader-dot')));
      dots.hidden = false;
      delete dots.dataset.ready;
      page.scrollTo({ left: 0, behavior: 'instant' });
      current = 0;
      root.classList.add('reader-swipe');
      updateDeck();
    }
    render();
  } catch (err) {
    if (root.isConnected) page.textContent = 'Daily Mercies could not load: ' + (err?.message || 'Unknown error');
  }
}
