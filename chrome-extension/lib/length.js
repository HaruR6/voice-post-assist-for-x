// Xの重み付き文字数。上限280、日本語と絵文字は2、半角英数字は1、URLは23。
// 重み1の範囲は twitter-text の設定（version 3）に合わせている。
export const LIMIT = 280;
const URL_WEIGHT = 23;
const LIGHT_RANGES = [[0, 4351], [8192, 8205], [8208, 8223], [8242, 8247]];

const ASCII_URL = String.raw`https?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[\/?#][\w\-.~:\/?#\[\]@!$&'()*+,;=%]*)?`;
// http のない「example.com/abc」もXはURLとみなす。主なドメイン末尾だけに対応した近似。
const BARE_URL = String.raw`(?<![\w@.\/-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|jp|io|dev|app|ai|co|me|tv|info|biz|xyz)(?![\w-]|\.[a-z0-9])(?:\/[\w\-.~:\/?#\[\]@!$&'()*+,;=%]*)?`;
const URLS = new RegExp(`${ASCII_URL}|${BARE_URL}`, 'gi');

const EMOJI = /^\p{RGI_Emoji}$/v;
const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

function plainWeight(text) {
  let total = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (EMOJI.test(segment)) {
      total += 2;
      continue;
    }
    for (const char of segment) {
      const code = char.codePointAt(0);
      total += LIGHT_RANGES.some(([from, to]) => code >= from && code <= to) ? 1 : 2;
    }
  }
  return total;
}

export function weightedLength(input) {
  const text = input.normalize('NFC');
  let total = 0;
  let last = 0;
  for (const match of text.matchAll(URLS)) {
    // 文末の句読点はURLに含めない
    const url = match[0].replace(/[.,:;!?'")\]]+$/, '');
    total += plainWeight(text.slice(last, match.index)) + URL_WEIGHT;
    last = match.index + url.length;
  }
  return total + plainWeight(text.slice(last));
}

export function describeLength(text) {
  const rest = LIMIT - weightedLength(text);
  return rest >= 0
    ? { fits: true, label: `あと全角約${Math.floor(rest / 2)}字` }
    : { fits: false, label: `全角約${Math.ceil(-rest / 2)}字オーバー` };
}
