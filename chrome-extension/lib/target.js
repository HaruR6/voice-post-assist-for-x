// 開いているタブのアドレスだけから、返信先のポストを見分ける。ページの中身は読まない。
const X_PAGE = /^https:\/\/(?:x|twitter)\.com\//;
const POST = /^https:\/\/(?:x|twitter)\.com\/(\w{1,20})\/(?:web\/)?status\/(\d{1,20})(?=[/?#]|$)/;

export const isX = (url) => X_PAGE.test(url ?? '');

export function findPost(url) {
  const found = (url ?? '').match(POST);
  if (!found) return null;
  // x.com/i/status/… のように、アドレスから相手が分からない形もある
  return { id: found[2], name: found[1] === 'i' ? '' : found[1] };
}

export function composeUrl(text, replyTo) {
  const reply = replyTo ? `&in_reply_to=${replyTo.id}` : '';
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}${reply}`;
}
