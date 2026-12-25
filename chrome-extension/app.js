import { describeLength } from './lib/length.js';
import { Listener, Recognition } from './lib/listen.js';
import { composeUrl, findPost, isX } from './lib/target.js';
import { compose, createSession, hasContent, modelState } from './lib/compose.js';

const $ = (id) => document.getElementById(id);
// マイクの許可はパネルでは出せないので、準備だけは通常のタブで行う
const setupTab = new URLSearchParams(location.search).has('setup');
let xTabId = null; // アイコンが押されたときのタブ
const CONSENT = '2'; // データの扱いを変えたら番号を上げ、もう一度同意を求める
const SPEECH = { langs: ['ja-JP'], processLocally: true };

const LISTEN_ERRORS = {
  'not-allowed': 'マイクが許可されていません。「準備の画面を開く」から許可してください。',
  'service-not-allowed': '音声認識が使えない設定になっています。「準備の画面を開く」から方法を変えられます。',
  'audio-capture': 'マイクが見つかりません。接続を確認して、もう一度話してください。',
  network: '音声認識の通信に失敗しました。もう一度話すか、メモに直接書いてください。',
  'language-not-supported': '日本語の音声認識が使えません。「準備の画面を開く」から方法を変えられます。',
};

let state = 'idle'; // idle | listening | finishing | generating
let listener = null;
let abort = null;
let sessionPromise = null;
let memoVersion = 0;      // メモが変わるたびに増える
let draftVersion = 0;     // 投稿案のもとになったメモの版
let draftEdited = false;
let previous = null;
let post = null;          // 話し始めたときに開いていたポスト
let asReply = false;      // そのポストへの返信にするか

// ---- 表示 ----
function setState(next, message) {
  state = next;
  $('panel').dataset.state = next;
  $('mainBtn').textContent = { idle: '話す', listening: '停止', finishing: '停止中', generating: '中止' }[next];
  if (message) $('status').textContent = message;
  refresh();
}

function refresh() {
  const idle = state === 'idle';
  const memo = $('memo').value.trim();
  const draft = $('draft').value.trim();
  const { fits, label } = describeLength($('draft').value);
  $('length').textContent = draft ? label : '';
  $('length').classList.toggle('over', !fits);
  $('mainBtn').disabled = state === 'finishing';
  $('memo').readOnly = state === 'listening' || state === 'finishing';
  $('addBtn').disabled = !idle || !memo;
  $('remakeBtn').disabled = !idle || !memo;
  $('copyMemoBtn').disabled = !memo;
  $('clearBtn').disabled = !idle || !(memo || draft);
  $('sendBtn').disabled = !idle || !draft || !fits;
  $('copyBtn').disabled = !draft;
  $('stale').hidden = !draft || draftVersion === memoVersion;
  $('restoreBtn').hidden = !idle || !previous;
  $('target').hidden = !post;
  if (post) {
    const who = post.name ? `@${post.name} のポスト` : '開いているポスト';
    $('targetText').textContent = asReply ? `${who}への返信` : '普通の投稿（返信ではありません）';
    $('targetBtn').textContent = asReply ? '普通の投稿にする' : `${who}への返信にする`;
  }
}

function setQuestion(text) {
  $('questionText').textContent = text;
  $('question').hidden = !text;
}

function setDraft(text, version) {
  $('draft').value = text;
  draftVersion = version;
  draftEdited = false;
  $('candidate').hidden = true;
}

// ---- 話す ----
const snapshot = () => (($('memo').value + $('draft').value).trim()
  ? { memo: $('memo').value, draft: $('draft').value, post, asReply } : null);

function clearAll() {
  previous = snapshot() ?? previous;
  $('memo').value = '';
  setDraft('', ++memoVersion);
  setQuestion('');
}

function listen({ append, target = null }) {
  if (state !== 'idle') return;
  if (!append) {
    clearAll();
    post = target;
    asReply = Boolean(target);
  }
  setQuestion('');
  $('candidate').hidden = true;
  const base = append ? $('memo').value.trimEnd() + '\n' : '';
  const before = $('memo').value;

  setState('listening', '聞き取り中。話し終わって黙ると、自動で止まります。');
  warmUp();
  listener = new Listener({
    local: localStorage.engine === 'local',
    silenceMs: Number($('silenceSec').value) * 1000,
    onText(finals, interim) {
      $('memo').value = base + finals;
      $('interim').textContent = interim;
    },
    onSilence(ratio) { $('silence').firstElementChild.style.width = `${ratio * 100}%`; },
    onDone({ text, error }) {
      listener = null;
      $('interim').textContent = '';
      $('memo').value = text ? base + text : before;
      if (text) memoVersion++;
      if (error) {
        const reason = LISTEN_ERRORS[error] ?? '聞き取りが途中で止まりました。もう一度話すか、メモに直接書いてください。';
        setState('idle', reason + (text ? ' 聞き取れた分はメモに残しています。' : ''));
      } else if (!hasContent(text)) {
        setState('idle', '話の内容を聞き取れませんでした。もう一度話してください。');
      } else {
        make({ autoSend: !append });
      }
    },
  });
  listener.start();
}

function stopListening() {
  setState('finishing', '最後の言葉を確定しています。');
  listener.stop();
}

// ---- まとめる ----
// 話している間にAIを起こしておき、待ち時間を減らす
function warmUp() {
  sessionPromise ??= modelState().then((s) => {
    if (s !== 'available') throw new Error('model-' + s);
    return createSession();
  });
  sessionPromise.catch(() => { sessionPromise = null; });
  return sessionPromise;
}

async function make({ autoSend }) {
  const memo = $('memo').value.trim();
  if (!hasContent(memo)) {
    setState('idle', 'メモに内容がないので、投稿案は作りませんでした。');
    return;
  }
  const version = memoVersion;
  const controller = abort = new AbortController();
  setQuestion('');
  $('candidate').hidden = true;
  setState('generating', 'まとめています。');
  try {
    const session = await warmUp();
    controller.signal.throwIfAborted();
    const { post, question } = await compose(session, memo, controller.signal);
    controller.signal.throwIfAborted();
    if (version !== memoVersion) {
      setState('idle', 'まとめている間にメモが変わりました。「まとめ直す」を押してください。');
      return;
    }
    setQuestion(question);
    if (draftEdited && $('draft').value.trim()) {
      // 手直しした案は、本人が選ぶまで置き換えない
      $('candidateText').textContent = post;
      $('candidate').hidden = false;
      setState('idle', '新しい案ができました。どちらを使うか選んでください。');
      return;
    }
    setDraft(post, version);
    if (!describeLength(post).fits) {
      setState('idle', '140字に収まりませんでした。投稿案を短く直してください。');
    } else if (question) {
      setState('idle', '確認したいことがあるので、Xに入れる前に止めました。');
    } else if (autoSend) {
      setState('idle');
      await sendToX();
    } else {
      setState('idle', 'まとめました。よければ「Xに入れる」を押してください。');
    }
  } catch (error) {
    if (controller.signal.aborted) {
      setState('idle', '中止しました。メモは残っています。');
      return;
    }
    console.error('まとめに失敗:', error.name); // 本文は記録しない
    sessionPromise = null;
    setState('idle', String(error.message).startsWith('model-')
      ? 'AIの準備ができていません。「準備の画面を開く」から準備してください。メモは残っています。'
      : 'まとめられませんでした。「まとめ直す」でもう一度試せます。メモは残っています。');
  }
}

// ---- 渡す ----
async function sendToX() {
  const text = $('draft').value.trim();
  try {
    const replying = post && asReply;
    const url = composeUrl(text, replying ? post : null);
    // 今見ているXのタブの中で投稿画面を開く。X以外の画面なら、そのページは変えずに新しいタブで開く。
    const tab = xTabId === null ? null : await chrome.tabs.get(xTabId).catch(() => null);
    if (isX(tab?.url)) await chrome.tabs.update(tab.id, { url, active: true });
    else xTabId = (await chrome.tabs.create({ url })).id;
    setState('idle', replying
      ? 'Xの返信画面に入れました。返信先と文章を確かめてから投稿してください。'
      : 'Xの投稿画面に入れました。読み返してから投稿してください。');
  } catch {
    setState('idle', 'Xの画面を開けませんでした。「コピー」で貼り付けてください。');
  }
}

async function copy(id) {
  try {
    await navigator.clipboard.writeText($(id).value.trim());
    $('status').textContent = 'コピーしました。';
  } catch {
    $('status').textContent = 'コピーできませんでした。文章を選んでコピーしてください。';
  }
}

// ---- 初回の準備 ----
async function localSpeechState() {
  const SR = Recognition();
  if (!SR?.available) return 'unavailable';
  try { return await SR.available(SPEECH); } catch { return 'unavailable'; }
}

async function micGranted() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch { return false; }
}

async function checkSetup() {
  const [local, mic, ai] = await Promise.all([localSpeechState(), micGranted(), modelState().catch(() => 'unavailable')]);
  const engine = localStorage.engine;
  const consent = localStorage.consent === CONSENT;
  const engineReady = consent && (engine === 'online' || (engine === 'local' && local === 'available'));
  return { consent, local, mic, ai, engineReady, ready: engineReady && mic && ai === 'available' };
}

async function showSetup() {
  const s = await checkSetup();
  $('work').hidden = true;
  $('setup').hidden = false;
  $('consent').checked = s.consent;
  $('engineBtn').disabled = !s.consent;
  $('localRow').querySelector('input').disabled = s.local === 'unavailable';
  const pick = localStorage.engine && !(localStorage.engine === 'local' && s.local === 'unavailable')
    ? localStorage.engine
    : s.local === 'unavailable' ? null : 'local'; // 外部に送る方法は自動では選ばない
  for (const radio of document.getElementsByName('engine')) radio.checked = radio.value === pick;
  $('engineState').textContent = s.engineReady ? '✓ 準備できました'
    : s.local === 'unavailable' ? 'このChromeでは、PCの中での処理は使えません。' : '';
  $('micState').textContent = s.mic ? '✓ 準備できました' : '';
  $('aiState').textContent = s.ai === 'available' ? '✓ 準備できました'
    : s.ai === 'unavailable' ? 'このPCのChromeでは内蔵AIが使えません。音声メモの作成とコピーはできます。'
    : s.ai === 'downloading' ? 'ダウンロード中です。ボタンを押すと進み具合が出ます。' : '';
  $('aiBtn').disabled = !s.consent || s.ai === 'available' || s.ai === 'unavailable';
  $('micBtn').disabled = s.mic || !s.consent;
  $('setupDone').disabled = !(s.engineReady && s.mic && (s.ai === 'available' || s.ai === 'unavailable'));
}

function showWork() {
  $('setup').hidden = true;
  $('work').hidden = false;
  $('engineNote').textContent = localStorage.engine === 'local'
    ? '音声の処理: このPCの中' : '音声の処理: Chromeの標準の音声認識（外部に送られることがあります）';
  refresh();
}

$('consent').onchange = () => {
  if ($('consent').checked) localStorage.consent = CONSENT;
  else localStorage.removeItem('consent');
  showSetup();
};

$('engineBtn').onclick = async () => {
  const choice = document.querySelector('[name=engine]:checked')?.value;
  if (!choice) {
    $('engineState').textContent = 'どちらかを選んでください。';
    return;
  }
  if (choice === 'local') {
    $('engineState').textContent = '日本語データを準備しています。';
    // installはクリック直後に呼ぶ必要がある。準備済みならすぐ終わる。
    const ok = await Recognition().install(SPEECH).catch(() => false);
    if (!ok) {
      $('engineState').textContent = '準備できませんでした。もう一度試すか、もう一方の方法を選んでください。';
      return;
    }
  }
  localStorage.engine = choice;
  showSetup();
};

$('micBtn').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    showSetup();
  } catch (error) {
    $('micState').textContent = error.name === 'NotFoundError'
      ? 'マイクが見つかりません。接続を確認してください。'
      : '許可されませんでした。アドレス欄の左のアイコンから、マイクを許可に変えられます。';
  }
};

$('aiBtn').onclick = async () => {
  $('aiBtn').disabled = true;
  $('aiState').textContent = '準備しています。このタブを開いたままにしてください。';
  try {
    const session = await createSession({
      onProgress: (loaded) => { $('aiState').textContent = `ダウンロード中 ${Math.floor(loaded * 100)}%。このタブを開いたままにしてください。`; },
    });
    sessionPromise = Promise.resolve(session);
    showSetup();
  } catch (error) {
    console.error('AIの準備に失敗:', error.name);
    $('aiState').textContent = '準備できませんでした。空き容量（22GB以上）と通信を確認して、もう一度押してください。';
    $('aiBtn').disabled = false;
  }
};

const openSetupTab = () => chrome.tabs.create({ url: chrome.runtime.getURL('app.html?setup') });
$('setupDone').onclick = () => window.close();
$('openSetup').onclick = $('needSetupBtn').onclick = openSetupTab;

// ---- 操作 ----
// 拡張アイコンと大きなボタンは同じ動き。ただしアイコンでは、まとめている最中に中止しない。
let starting = false;
async function begin({ fromIcon }) {
  if (starting) return;
  starting = true;
  let tab = null;
  try {
    // アイコンなら押されたタブ、パネルのボタンなら今見ているタブを返信先の候補にする
    if (fromIcon) tab = await chrome.tabs.get(xTabId);
    else [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (isX(tab?.url)) xTabId = tab.id;
  } catch { /* 分からなければ普通の投稿にする */ }
  starting = false;
  listen({ append: false, target: findPost(tab?.url) });
}

function press({ fromIcon = false } = {}) {
  if ($('work').hidden) return;
  if (state === 'idle') begin({ fromIcon });
  else if (state === 'listening') stopListening();
  else if (state === 'generating' && !fromIcon) abort.abort();
}

$('mainBtn').onclick = () => press();
$('addBtn').onclick = () => listen({ append: true });
$('remakeBtn').onclick = () => make({ autoSend: false });
$('clearBtn').onclick = () => { clearAll(); setState('idle', '消しました。「ひとつ前の内容に戻す」で戻せます。'); };
$('targetBtn').onclick = () => { asReply = !asReply; refresh(); };
$('sendBtn').onclick = sendToX;
$('copyBtn').onclick = () => copy('draft');
$('copyMemoBtn').onclick = () => copy('memo');
$('memo').oninput = () => { memoVersion++; refresh(); };
$('draft').oninput = () => { draftEdited = true; refresh(); };
$('useBtn').onclick = () => { setDraft($('candidateText').textContent, memoVersion); refresh(); };
$('keepBtn').onclick = () => { $('candidate').hidden = true; };
$('restoreBtn').onclick = () => {
  const back = previous;
  previous = snapshot();
  ({ post, asReply } = back);
  $('memo').value = back.memo;
  setDraft(back.draft, ++memoVersion);
  setQuestion('');
  setState('idle', 'ひとつ前の内容に戻しました。');
};
$('silenceSec').value = localStorage.silenceSec ?? '4';
$('silenceSec').onchange = () => { localStorage.silenceSec = $('silenceSec').value; };

// ---- 開始 ----
async function openPanel() {
  const s = await checkSetup();
  const usable = s.engineReady && s.mic && (s.ai === 'available' || s.ai === 'unavailable');
  $('needSetup').hidden = usable;
  $('work').hidden = !usable;
  if (usable) showWork();
}

if (setupTab) {
  await showSetup();
} else {
  await openPanel();
  const here = (await globalThis.chrome?.windows?.getCurrent())?.id;
  // 準備が済んでから受け付ける。アイコン側は受け取るまで送り直してくる。
  globalThis.chrome?.runtime?.onMessage?.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message.type !== 'press' || message.windowId !== here) return; // 別ウィンドウのパネルは反応しない
    xTabId = message.tabId;
    // 別タブで準備を終えたあとなら、ここで使える状態に切り替わる
    (async () => {
      if ($('work').hidden) await openPanel();
      press({ fromIcon: true });
    })();
    reply(true);
  });
}
