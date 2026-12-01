// Scripture readings use the same public-domain Berean Standard Bible as the Library.
const API = 'https://bible.helloao.org/api/BSB';
const MAX_CHAPTERS = 12;
const comparableBook = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const positive = n => Number.isSafeInteger(n) && n > 0;

export function splitScriptureReferences(value) {
  let context = null;
  return String(value || '').split(/\s*(?:;|,|\band\b|&)\s*/i).map(x => x.trim()).filter(Boolean).map(label => {
    const clean = label.replace(/\s*\((?:excerpt|[A-Z][A-Z0-9-]{1,9})\)\s*$/i, '')
      .replace(/[–—−]/g, '-').replace(/\s*([:-])\s*/g, '$1');
    const explicit = clean.match(/^((?:[1-3]\s*)?[A-Za-z][A-Za-z .]*?)\s+(\d.*)$/);
    const book = explicit?.[1].trim() || context?.book;
    const address = explicit?.[2] || clean;
    const shape = address.match(/^(\d+)(?::(\d+)[a-d]?)?(?:-(\d+)[a-d]?(?::(\d+)[a-d]?)?)?$/i);
    if (!shape || !book) return { label };
    const [, a, b, c, d] = shape;
    const shorthand = !explicit && !b && !d && context.verseMode;
    const chapter = shorthand ? context.chapter : Number(a);
    const startVerse = shorthand ? Number(a) : b ? Number(b) : null;
    const endChapter = d || (!b && !shorthand && c) ? Number(c) : chapter;
    const endVerse = d ? Number(d) : c && (b || shorthand) ? Number(c) : startVerse;
    if (!positive(chapter) || !positive(endChapter) || endChapter < chapter ||
        (startVerse !== null && !positive(startVerse)) || (endVerse !== null && !positive(endVerse)) ||
        (endChapter === chapter && startVerse !== null && endVerse < startVerse)) return { label };
    const verseMode = startVerse !== null || endVerse !== null;
    context = { book, chapter: endChapter, verseMode };
    // Keep full book names visible even when the source uses shorthand.
    const display = startVerse === null
      ? (endChapter === chapter ? String(chapter) : `${chapter}–${endChapter}`)
      : endChapter !== chapter ? `${chapter}:${startVerse}–${endChapter}:${endVerse}`
        : `${chapter}:${startVerse}${endVerse === startVerse ? '' : '–' + endVerse}`;
    return { label: `${book} ${display}`, book, chapter, startVerse, endChapter, endVerse };
  });
}

export function createScriptureLoader(fetcher = globalThis.fetch.bind(globalThis)) {
  const requests = new Map();
  function read(path) {
    if (requests.has(path)) return requests.get(path);
    const promise = (async () => {
      const response = await fetcher(API + path, {
        credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Scripture service unavailable');
      return response.json();
    })();
    requests.set(path, promise);
    promise.catch(() => requests.delete(path));
    return promise;
  }
  return async function load(ref) {
    if (!ref.book || ref.endChapter - ref.chapter >= MAX_CHAPTERS)
      throw new Error('Reference not supported');
    const catalog = await read('/books.json');
    const book = (catalog.books || []).find(b =>
      [b.id, b.name, b.commonName, b.shortName, b.id === 'PSA' ? 'Psalm' : null]
        .some(n => comparableBook(n) === comparableBook(ref.book)));
    if (!book || !/^[A-Z0-9]{3}$/.test(book.id) || ref.endChapter > book.numberOfChapters)
      throw new Error('Unknown Bible chapter');
    const chapters = Array.from({ length: ref.endChapter - ref.chapter + 1 }, (_, i) => ref.chapter + i);
    return Promise.all(chapters.map(async chapter => {
      const result = await read(`/${book.id}/${chapter}.simple.json`);
      if (result.chapter?.number !== chapter || !Array.isArray(result.chapter.content))
        throw new Error('The Scripture response was incomplete');
      const first = chapter === ref.chapter ? ref.startVerse : null;
      const last = chapter === ref.endChapter ? ref.endVerse : null;
      const verses = result.chapter.content.filter(item => item.type === 'verse' && positive(item.number) &&
        typeof item.text === 'string' && item.text.trim() && (first === null || item.number >= first) &&
        (last === null || item.number <= last));
      const maxVerse = Math.max(0, ...result.chapter.content.filter(x => x.type === 'verse').map(x => x.number));
      if (!verses.length || (last !== null && last > maxVerse))
        throw new Error('Bible verses not found');
      return { chapter, verses: verses.map(({ number, text }) => ({
        number, text: text.replace(/,([“‘])/g, ', $1').replace(/ +([”’])/g, '$1').trim(),
      })) };
    }));
  };
}
