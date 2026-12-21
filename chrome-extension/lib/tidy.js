// 端末内の音声認識は「映画 が 良かっ た」のように単語を空白で区切る。英単語どうしの空白だけ残して詰める。
export function tidy(text) {
  return text
    .replace(/(?<![\x21-\x7e])[ \t\u3000]+|[ \t\u3000]+(?![\x21-\x7e])/g, '')
    .replace(/(?<=\d)[ \t]+(?=\d)/g, '');
}

// 認識結果の区切りは、たいてい話し手が息をついた場所。句読点がなければ読点でつなぐ。
export function join(parts) {
  return parts.map(tidy).filter(Boolean)
    .reduce((all, part) => all + (all && !/[。、！？!?\n]$/.test(all) && !/^[。、！？!?]/.test(part) ? '、' : '') + part, '');
}
