const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../lite/news-links.js'), 'utf8');
const render = vm.runInNewContext(source + '\nNewsLinks.render', {URL, location:{origin:'https://kteppk.ru'}});

test('turns a survey URL into a link and leaves surrounding punctuation outside', () => {
  assert.equal(render('Пройдите опрос (https://kteppk.ru/?open=survey).'),
    'Пройдите опрос (<a href="https://kteppk.ru/?open=survey">https://kteppk.ru/?open=survey</a>).');
});

test('escapes text and address attributes and keeps balanced URL parentheses', () => {
  assert.equal(render('<b>Отчёт</b> https://example.org/Report(1)?a=1&b=2.'),
    '&lt;b&gt;Отчёт&lt;/b&gt; <a href="https://example.org/Report(1)?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://example.org/Report(1)?a=1&amp;b=2</a>.');
  assert.doesNotMatch(render('javascript:alert(1) data:text/html,<img src=x> https://user:pass@example.org'), /<a |<img/);
});

test('leaves URLs cut across a news preview unlinked', () => {
  const body = 'Опрос https://kteppk.ru/?open=survey';
  assert.equal(render(body, {limit:25}), body.slice(0,25));
  assert.equal(render(body, {truncated:true}), body);
  assert.match(render(body), /<a href="https:\/\/kteppk\.ru\/\?open=survey">/);
});
