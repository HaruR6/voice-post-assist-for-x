// 音声認識。話し終わって黙ると自動で止まり、最後の結果を確定してから onDone を1回だけ呼ぶ。
import { join, tidy } from './tidy.js';

const NO_SPEECH_MS = 10000; // 一言も聞こえないまま待つ長さ
const MAX_MS = 5 * 60 * 1000; // 物音などで止まらなくなっても、ここで必ずマイクを切る
const FINISH_MS = 3000;     // 停止後に最後の結果を待つ長さ
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported']);

export const Recognition = () => globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

export class Listener {
  #rec = null;
  #committed = '';
  #finals = '';
  #interim = '';
  #error = null;
  #stopping = false;
  #done = false;
  #lastHeard = null;
  #begunAt = 0;
  #startedAt = 0;
  #quickEnds = 0;
  #ticker = 0;
  #finishTimer = 0;

  constructor({ local, silenceMs, onText, onSilence, onDone }) {
    Object.assign(this, { local, silenceMs, onText, onSilence, onDone });
  }

  start() {
    this.#startedAt = Date.now();
    this.#ticker = setInterval(() => this.#tick(), 150);
    this.#begin();
  }

  stop() {
    if (this.#stopping || this.#done) return;
    this.#stopping = true;
    this.#finishTimer = setTimeout(() => {
      this.#rec?.abort();
      this.#finish();
    }, FINISH_MS);
    try { this.#rec.stop(); } catch { this.#finish(); }
  }

  #begin() {
    const rec = new (Recognition())();
    this.#rec = rec;
    this.#begunAt = Date.now();
    rec.lang = 'ja-JP';
    rec.continuous = true;
    rec.interimResults = true;
    if (this.local) rec.processLocally = true;

    rec.onstart = () => { this.#lastHeard ??= Date.now(); };
    rec.onresult = (event) => {
      if (this.#done) return;
      // 毎回すべての結果から組み直すので、同じ発話が二重に足されない
      const finalParts = [];
      const interimParts = [];
      for (const result of event.results) {
        if (result.isFinal) finalParts.push(result[0].transcript);
        else interimParts.push(result[0].transcript);
      }
      const finals = join(finalParts);
      const interim = tidy(interimParts.join(''));
      if (finals + interim !== this.#finals + this.#interim) this.#lastHeard = Date.now();
      this.#finals = finals;
      this.#interim = interim;
      this.onText(join([this.#committed, finals]), interim);
    };
    rec.onerror = (event) => { if (FATAL.has(event.error)) this.#error = event.error; };
    rec.onend = () => this.#ended();

    try { rec.start(); } catch { this.#error = 'start-failed'; this.#finish(); }
  }

  #ended() {
    if (this.#done) return;
    this.#commit();
    if (this.#stopping || this.#error) return this.#finish();
    // 話の途中でブラウザ側が認識を区切ることがある。沈黙の時間内なら聞き取りを続ける。
    this.#quickEnds = Date.now() - this.#begunAt < 500 ? this.#quickEnds + 1 : 0;
    if (this.#quickEnds >= 3) {
      this.#error = 'ended';
      return this.#finish();
    }
    this.#begin();
  }

  #commit() {
    this.#committed = join([this.#committed, this.#finals, this.#interim]);
    this.#finals = this.#interim = '';
  }

  #tick() {
    if (this.#stopping || this.#lastHeard === null) return; // マイクの許可待ちは数えない
    const heard = this.#committed + this.#finals + this.#interim;
    const limit = heard ? this.silenceMs : NO_SPEECH_MS;
    const quiet = Date.now() - this.#lastHeard;
    this.onSilence(Math.min(1, quiet / limit));
    if (quiet >= limit || Date.now() - this.#startedAt >= (this.maxMs ?? MAX_MS)) this.stop();
  }

  #finish() {
    if (this.#done) return;
    this.#done = true;
    clearInterval(this.#ticker);
    clearTimeout(this.#finishTimer);
    this.#commit();
    this.onDone({ text: this.#committed.trim(), error: this.#error });
  }
}
