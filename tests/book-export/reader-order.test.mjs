import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReaderOrder } from '../../book-export/reader-preview.js';
import { suggestReadingDays } from '../../book-export/suggested-days.js';

const series = 'The God Who Came Near';
const lessons = [
  {id:'dec4',title:'The King Who Would Come',series_name:series,series_order:4},
  {id:'jan',title:'God Created Me'},
  {id:'undated',title:'Unnumbered',series_name:series},
  {id:'dec1',title:'The Promise in the Ruins',series_name:series,series_order:1},
];

test('uses the same suggestions as Book Admin, orders by day, and retains unplaced entries', () => {
  const original = JSON.stringify(lessons);
  const expected = suggestReadingDays(lessons);
  const { entries, initialIndex } = buildReaderOrder(lessons, new Date(2026,11,1,12));
  assert.deepEqual(entries.map(x=>x.lesson.id),['jan','dec1','dec4','undated']);
  for (const entry of entries) assert.deepEqual(entry.suggestion, expected.get(entry.lesson.id));
  assert.equal(entries[initialIndex].lesson.id,'dec1');
  assert.equal(JSON.stringify(lessons),original);
});

test('skips blank days and keeps December aligned in leap years', () => {
  const on = date => buildReaderOrder(lessons,date).initialIndex;
  assert.equal(on(new Date(2028,11,4,12)),2);
  assert.equal(on(new Date(2028,11,2,12)),0);
  assert.equal(on(new Date(2028,1,29,12)),0);
});
