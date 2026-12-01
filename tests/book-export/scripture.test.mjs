import test from 'node:test';
import assert from 'node:assert/strict';
import { splitScriptureReferences as split, createScriptureLoader } from '../../book-export/scripture.js';

test('splits independently clickable readings and expands inherited book/chapter', () => {
  assert.deepEqual(split('2 Samuel 4:9–11; 1 Samuel 17:37; 24:4–15; 26:9–11, 23–24 and Psalm 23').map(x => x.label), [
    '2 Samuel 4:9–11', '1 Samuel 17:37', '1 Samuel 24:4–15', '1 Samuel 26:9–11', '1 Samuel 26:23–24', 'Psalm 23',
  ]);
  assert.deepEqual(split('John 9 and John 11:1–45 (CSB)').map(x => x.label), ['John 9', 'John 11:1–45']);
  assert.equal(split('See the footnote')[0].book, undefined);
});

test('whole chapters, ranges across chapters, and malformed references', () => {
  assert.deepEqual(split('Numbers 22:1–24:25')[0], {
    label: 'Numbers 22:1–24:25', book: 'Numbers', chapter: 22, startVerse: 1, endChapter: 24, endVerse: 25,
  });
  assert.equal(split('John 9–11')[0].endChapter, 11);
  assert.equal(split('John 9–11')[0].endVerse, null);
  for (const b of ['John 0', 'John 3:0', 'John 3:8–4', 'John 3:1–2:20']) assert.equal(split(b)[0].book, undefined);
});

const books = { books: [{ id: 'PSA', name: 'Psalms', numberOfChapters: 150 }] };
const chapter = number => ({ chapter: { number, content: [
  { type: 'heading', text: 'Heading' }, ...[1, 2, 3, 4].map(number => ({ type: 'verse', number, text: 'Verse ' + number })),
] } });
test('loads chapter slices in order and reuses the same chapter requests', async () => {
  const calls = [];
  const load = createScriptureLoader(async (url, options) => {
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    return { ok: true, json: async () => url.endsWith('books.json') ? books : chapter(Number(url.split('/').pop().split('.')[0])) };
  });
  const [ref] = split('Psalm 22:3–23:2');
  assert.deepEqual((await load(ref)).map(c => [c.chapter, c.verses.map(v => v.number)]), [[22,[3,4]],[23,[1,2]]]);
  assert.equal((await load(split('Psalm 23')[0]))[0].verses.length, 4);
  assert.equal(calls.length, 3);
  await assert.rejects(load(split('Psalm 23:3–10')[0]), /not found/);
  await assert.rejects(load(split('Psalm 20–32')[0]), /not supported/);
});

test('failed network responses can be retried and are not presented as partial success', async () => {
  let tries = 0;
  const load = createScriptureLoader(async url => {
    if (url.endsWith('books.json')) return { ok: true, json: async () => books };
    if (++tries === 1) return { ok: false };
    return { ok: true, json: async () => chapter(23) };
  });
  const [ref] = split('Psalm 23:2');
  await assert.rejects(load(ref), /unavailable/);
  assert.deepEqual((await load(ref))[0].verses, [{ number: 2, text: 'Verse 2' }]);
});
