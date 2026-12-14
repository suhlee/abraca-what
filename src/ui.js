/* 아브라카왓 — 화면과 진행 */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var veil = document.getElementById('veil');
  var sheet = document.getElementById('sheet');
  var stage = document.getElementById('stage');
  var fx = document.getElementById('fx');

  var S = null;
  var sel = null;
  var busy = false;
  var lastSlot = null;
  var lastLine = '';
  var waver = null;
  var actx = null;

  var opts = {
    mode: '2p',
    easy: true,
    sound: true,
    hint: false,
    names: ['아빠', '승민']
  };

  /* ---------- 저장 ---------- */

  function savePref(key, val) {
    try { localStorage.setItem('abq.' + key, String(val)); } catch (e) {}
  }
  function loadPrefs() {
    try {
      var m = localStorage.getItem('abq.mode'); if (m === '2p' || m === 'ai') opts.mode = m;
      var e = localStorage.getItem('abq.easy'); if (e !== null) opts.easy = e !== '0';
      var sd = localStorage.getItem('abq.sound'); if (sd !== null) opts.sound = sd !== '0';
      var h = localStorage.getItem('abq.hint'); if (h !== null) opts.hint = h === '1';
      var n0 = localStorage.getItem('abq.name0'); if (n0) opts.names[0] = n0;
      var n1 = localStorage.getItem('abq.name1'); if (n1) opts.names[1] = n1;
    } catch (e) {}
    if (!opts.names[0]) opts.names[0] = '아빠';
    if (!opts.names[1]) opts.names[1] = '승민';
  }

  /* ---------- 소리 ---------- */

  function audio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!actx) actx = new AC();
      if (actx.state === 'suspended' && actx.resume) actx.resume();
      return actx;
    } catch (e) { return null; }
  }

  function tone(freq, dur, type, delay, vol) {
    var c = audio();
    if (!c) return;
    try {
      var t0 = c.currentTime + (delay || 0);
      var o = c.createOscillator();
      var g = c.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.09, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(c.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) {}
  }

  function sfx(kind) {
    if (!opts.sound) return;
    if (kind === 'tap') tone(520, 0.07, 'triangle', 0, 0.05);
    else if (kind === 'cast') { tone(392, 0.1, 'triangle', 0, 0.07); tone(587, 0.14, 'triangle', 0.07, 0.06); }
    else if (kind === 'die') { tone(180, 0.05, 'square', 0, 0.05); tone(240, 0.05, 'square', 0.08, 0.05); tone(150, 0.07, 'square', 0.16, 0.05); }
    else if (kind === 'good') { tone(523, 0.12, 'sine', 0, 0.08); tone(659, 0.12, 'sine', 0.09, 0.08); tone(784, 0.2, 'sine', 0.18, 0.08); }
    else if (kind === 'bad') { tone(196, 0.16, 'sawtooth', 0, 0.05); tone(147, 0.22, 'sawtooth', 0.12, 0.05); }
    else if (kind === 'heal') { tone(659, 0.1, 'sine', 0, 0.06); tone(880, 0.16, 'sine', 0.08, 0.06); }
    else if (kind === 'win') { tone(523, 0.11, 'triangle', 0, 0.08); tone(659, 0.11, 'triangle', 0.1, 0.08); tone(784, 0.11, 'triangle', 0.2, 0.08); tone(1047, 0.3, 'triangle', 0.3, 0.09); }
    else if (kind === 'start') { tone(392, 0.1, 'triangle', 0, 0.07); tone(523, 0.1, 'triangle', 0.09, 0.07); tone(659, 0.18, 'triangle', 0.18, 0.07); }
  }

  /* ---------- 도구 ---------- */

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function gem(n, cls) {
    return '<span class="gem ' + (cls || 's') + ' c' + n + '">' + n + '</span>';
  }

  function hearts(p) {
    var out = '';
    for (var i = 0; i < Abraca.MAX_HP; i++) out += '<i class="' + (i < S.hp[p] ? '' : 'off') + '">♥</i>';
    return '<span class="hp" data-hp="' + p + '">' + out + '</span>';
  }

  function vpBox(p) {
    return '<span class="vp"><span class="star">⭐</span><span class="num">' + S.vp[p]
      + '</span><span class="of">/' + Abraca.WIN_VP + '</span></span>';
  }

  function viewer() {
    if (!S) return 0;
    if (S.mode === 'ai') return 0;
    return S.turn;
  }

  function unownedSecrets() {
    var c = 0;
    for (var i = 0; i < S.secrets.length; i++) if (S.secrets[i].owner === null) c++;
    return c;
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      var finished = false;
      var timer = setTimeout(done, ms);
      function done() { if (finished) return; finished = true; waver = null; clearTimeout(timer); resolve(); }
      waver = done;
    });
  }
  function skipNow() { if (waver) waver(); }

  /* ---------- 시작 화면 ---------- */

  function modeCard(id, emoji, title, sub) {
    return '<button class="mode-card' + (opts.mode === id ? ' on' : '') + '" data-act="mode" data-mode="' + id + '">'
      + '<span class="memoji">' + emoji + '</span>'
      + '<span><b>' + title + '</b><small>' + sub + '</small></span>'
      + '</button>';
  }

  function startHTML() {
    var nameFields = opts.mode === 'ai'
      ? '<div class="names" style="grid-template-columns:1fr"><label class="field"><span>내 이름</span>'
        + '<input data-name="0" value="' + esc(opts.names[0]) + '" maxlength="8" placeholder="나" autocomplete="off"></label></div>'
      : '<div class="names">'
        + '<label class="field"><span>플레이어 1</span><input data-name="0" value="' + esc(opts.names[0]) + '" maxlength="8" placeholder="아빠" autocomplete="off"></label>'
        + '<label class="field"><span>플레이어 2</span><input data-name="1" value="' + esc(opts.names[1]) + '" maxlength="8" placeholder="승민" autocomplete="off"></label>'
        + '</div>';

    return ''
      + '<div class="screen start">'
      + '  <div class="hero">'
      + '    <div class="crown">' + gem(2, 'm') + gem(4, 'm') + gem(6, 'm') + gem(8, 'm') + '</div>'
      + '    <h1 class="title">아브라카왓</h1>'
      + '    <p class="subtitle">내 돌은 안 보이고, <b>상대 돌은 다 보인다!</b></p>'
      + '  </div>'
      + '  <div class="mode-grid">'
      +      modeCard('2p', '👫', '둘이서 한 폰으로', '번갈아 하며 서로의 돌을 봐 줘요')
      +      modeCard('ai', '🥒', '피클 AI와 대결', '혼자서도 추리 연습')
      + '  </div>'
      + nameFields
      + '  <div class="toggle-row">'
      + '    <div class="tg"><b>7살도 쉬운 규칙</b><small>켜 두면 이어서 외칠 때 숫자 순서를 안 따져요</small></div>'
      + '    <button class="switch" data-act="easy" aria-pressed="' + (opts.easy ? 'true' : 'false') + '"><span></span></button>'
      + '  </div>'
      + '  <div class="stack start-actions">'
      + '    <button class="btn primary big" data-act="start">🪄 게임 시작</button>'
      + '    <button class="btn quiet" data-act="rules">📜 규칙과 주문 8가지 보기</button>'
      + '    <p class="fineprint">돌은 36개 — 1번은 1개, 8번은 8개.<br>8점을 먼저 모으면 이겨요. 💡 버튼을 누르면 확률 힌트도 볼 수 있어요.</p>'
      + '  </div>'
      + '</div>';
  }

  /* ---------- 게임 화면 ---------- */

  function turnBarHTML() {
    var label;
    if (S.phase === 'cast') label = '지금 <b>' + esc(S.names[S.turn]) + '</b> 차례';
    else if (S.phase === 'handoff') label = esc(S.names[S.turn]) + ' 차례 준비';
    else if (S.phase === 'roundEnd') label = '판이 끝났어요';
    else label = '';
    var ai = S.mode === 'ai' && S.turn === 1 ? ' 🤖' : '';
    return '<div class="turnbar">'
      + '<span class="roundtag">🎴 ' + S.round + '판</span>'
      + '<span class="turntag">' + label + ai + '</span>'
      + '<span class="icons">'
      + '<button class="icobtn' + (opts.hint ? ' on' : '') + '" data-act="hint" aria-label="추리 힌트">💡</button>'
      + '<button class="icobtn' + (opts.sound ? ' on' : '') + '" data-act="sound" aria-label="소리">' + (opts.sound ? '🔊' : '🔇') + '</button>'
      + '<button class="icobtn on" data-act="rules" aria-label="규칙">📜</button>'
      + '</span>'
      + '</div>';
  }

  function foePanel(p) {
    var st = '';
    var i;
    for (i = 0; i < S.hand[p].length; i++) st += gem(S.hand[p][i].n, 's');
    for (i = S.hand[p].length; i < Abraca.HAND_SIZE; i++) st += '<span class="back s empty">?</span>';
    var secCount = S.secretsOwned[p].length;
    var isAi = S.mode === 'ai' && p === 1;
    return '<section class="panel foe">'
      + '<div class="prow">'
      + '  <span class="pname"><span class="avatar">' + (isAi ? '🥒' : '🧙') + '</span><b>' + esc(S.names[p]) + '</b>'
      + '  <span class="badge">' + (isAi ? 'AI 상대' : '상대') + '</span></span>'
      +    hearts(p) + vpBox(p)
      + '</div>'
      + '<div class="handwrap"><span class="eye">👀</span><div class="stones">' + st + '</div></div>'
      + (secCount ? '<div class="secrets"><span class="sl">상대 비밀 돌</span><span class="none">🔮 ' + secCount + '개</span></div>' : '')
      + '</section>';
  }

  function mePanel(p) {
    var st = '';
    var i;
    for (i = 0; i < S.hand[p].length; i++) st += '<span class="back">?</span>';
    for (i = S.hand[p].length; i < Abraca.HAND_SIZE; i++) st += '<span class="back empty">·</span>';
    var owned = S.secretsOwned[p];
    var sec = '';
    if (owned.length) {
      sec = '<span class="sl">내 비밀 돌</span>';
      for (i = 0; i < owned.length; i++) sec += gem(owned[i].n, 's');
    } else {
      sec = '<span class="none">4번 주문으로 모은 비밀 돌은 +1점</span>';
    }
    return '<section class="panel mepanel">'
      + '<div class="prow">'
      + '  <span class="pname"><span class="avatar">🙋</span><b>' + esc(S.names[p]) + '</b><span class="badge me">나</span></span>'
      +    hearts(p) + vpBox(p)
      + '</div>'
      + '<div class="handwrap"><span class="eye">🙈</span><div class="stones">' + st + '</div></div>'
      + '<div class="secrets">' + sec + '</div>'
      + '</section>';
  }

  function boardHTML(v) {
    var rows = Abraca.deduction(S, v);
    var slots = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      slots += '<button class="slot" data-act="slot" data-n="' + r.n + '">'
        + gem(r.n, 's' + (lastSlot === r.n ? ' pop' : ''))
        + '<span class="cinfo"><span class="cnt"><b>' + r.onBoard + '</b>/' + r.total + '</span>'
        + (r.inOpp ? '<span class="mini">👤' + r.inOpp + '</span>' : '<span class="mini">&nbsp;</span>')
        + '</span></button>';
    }
    return '<section class="panel board">'
      + '<div class="boardhead"><b>🪄 마법진</b><small>나온 돌 / 전체 · 👤는 상대 손</small>'
      + '<span class="piles">🃏 <b>' + S.draw.length + '</b> · 🔮 <b>' + unownedSecrets() + '</b></span></div>'
      + '<div class="slots">' + slots + '</div>'
      + '</section>';
  }

  function spellsHTML(v) {
    var active = S.phase === 'cast' && S.turn === v && !busy;
    var probs = opts.hint ? Abraca.handProbs(S, v) : null;
    var html = '';
    for (var i = 0; i < Abraca.SPELLS.length; i++) {
      var sp = Abraca.SPELLS[i];
      var cls = 'spell c' + sp.n;
      if (!S.easy && S.lastCast !== null && sp.n < S.lastCast) cls += ' blocked';
      if (!active) cls += ' off';
      if (S.excluded[v].indexOf(sp.n) !== -1) cls += ' miss-known';
      if (sel === sp.n) cls += ' sel';
      html += '<button class="' + cls + '" data-act="pick" data-n="' + sp.n + '">'
        + gem(sp.n, 'm')
        + '<span class="stx"><b>' + sp.name + '</b><i>' + sp.emoji + ' ' + sp.tag + '</i></span>'
        + (probs ? '<span class="pct">' + Math.round(probs[sp.n] * 100) + '%</span>' : '')
        + '</button>';
    }
    return '<section class="panel spells-panel"><div class="spellgrid">' + html + '</div>' + guidelineHTML(v) + '</section>';
  }

  function guidelineHTML(v) {
    var tip;
    if (S.phase !== 'cast') {
      return '<div class="guideline"><p>' + (lastLine ? esc(lastLine) : '잠시만요...') + '</p></div>';
    }
    if (S.turn !== v) {
      return '<div class="guideline"><p>🤖 <b>' + esc(S.names[S.turn]) + '</b>가 추리하는 중...</p></div>';
    }
    if (sel) {
      var sp = Abraca.spellOf(sel);
      return '<div class="guideline">'
        + '<p><b>' + sel + '번 ' + sp.name + '</b><br>이대로 외칠까요?</p>'
        + '<button class="cancel" data-act="cancel">취소</button>'
        + '<button class="btn primary cast" data-act="go">🪄 외치기!</button>'
        + '</div>';
    }
    if (S.canContinue) {
      tip = S.easy
        ? '한 번 더 외치거나 <b>멈추기</b>를 고를 수 있어요.'
        : '이제 <b>' + S.lastCast + '~8번</b>만 이어서 외칠 수 있어요.';
    } else if (S.lastCast !== null && !S.easy) {
      tip = '이제 <b>' + S.lastCast + '~8번</b>만 외칠 수 있어요.';
    } else {
      tip = '숫자를 골라 <b>외쳐</b> 보세요. 내 손에 있는 숫자라야 성공!';
    }
    return '<div class="guideline"><p>' + tip + '</p></div>';
  }

  function gameHTML() {
    var v = viewer();
    return '<div class="screen game">'
      + turnBarHTML()
      + '<div class="col left">' + foePanel(1 - v) + boardHTML(v)
      + (lastLine ? '<p class="lastline">' + esc(lastLine) + '</p>' : '')
      + '</div>'
      + '<div class="col right">' + mePanel(v) + spellsHTML(v) + '</div>'
      + '</div>';
  }

  function endHTML() {
    var w = S.winner === 1 ? 1 : 0;
    var l = 1 - w;
    return '<div class="screen end">'
      + '<div class="win-hero"><div class="trophy">🏆</div><h2>' + esc(S.names[w]) + ' 우승!</h2>'
      + '<p>' + S.vp[w] + '점 · ' + S.vp[l] + '점</p></div>'
      + '<div class="panel">'
      + '<div class="scoreline win"><span class="nm">🥇 ' + esc(S.names[w]) + '</span><span class="tot">⭐ ' + S.vp[w] + '</span></div>'
      + '<div class="scoreline"><span class="nm">🥈 ' + esc(S.names[l]) + '</span><span class="tot">⭐ ' + S.vp[l] + '</span></div>'
      + '<p class="reason">' + S.round + '판 만에 8점을 넘었어요!</p>'
      + '</div>'
      + '<button class="btn primary big" data-act="again">🔁 다시 하기</button>'
      + '<button class="btn ghost" data-act="home">🏠 처음 화면으로</button>'
      + '</div>';
  }

  function paint() {
    try {
      if (!S) { app.innerHTML = startHTML(); return; }
      if (S.phase === 'gameEnd') { app.innerHTML = endHTML(); return; }
      app.innerHTML = gameHTML();
    } catch (e) {
      app.innerHTML = '<div class="panel" style="margin-top:40px">화면을 그리다 문제가 생겼어요. 처음으로 돌아갈게요.<br><button class="btn ghost" data-act="home" style="margin-top:10px">처음으로</button></div>';
    }
  }

  /* ---------- 가림막 ---------- */

  function showVeil() {
    var p = S.turn;
    veil.innerHTML = '<div class="veil-card">'
      + '<div class="veil-emoji">🤫</div>'
      + '<h2>' + esc(S.names[p]) + ' 차례!</h2>'
      + '<p>폰을 <b>' + esc(S.names[p]) + '</b>에게 넘겨주세요.</p>'
      + '<span class="warn">상대방은 화면을 보지 마세요!</span>'
      + '<button class="btn primary big" data-act="begin">🪄 ' + esc(S.names[p]) + ', 시작!</button>'
      + '<p class="veil-note">이 화면에는 상대 돌만 숫자가 보여요.<br>내 돌 5개는 끝까지 알 수 없어요!</p>'
      + '</div>';
    veil.hidden = false;
  }
  function hideVeil() { veil.hidden = true; veil.innerHTML = ''; }

  /* ---------- 시트 ---------- */

  function showSheet(html) { sheet.innerHTML = html; sheet.hidden = false; }
  function hideSheet() { sheet.hidden = true; sheet.innerHTML = ''; }

  function openRules() {
    var list = '';
    for (var i = 0; i < Abraca.SPELLS.length; i++) {
      var sp = Abraca.SPELLS[i];
      list += '<div class="rule">' + gem(sp.n, 's')
        + '<div class="rt"><b>' + sp.name + ' <small style="display:inline;color:var(--dim-2)">' + sp.tag + '</small></b>'
        + '<small>' + sp.desc + '</small></div></div>';
    }
    showSheet('<div class="sheet">'
      + '<h3>📜 주문 8가지</h3>'
      + '<p class="lead">숫자가 클수록 돌이 많아 성공하기 쉬워요.<br>1번은 1개뿐이라 제일 위험해요!</p>'
      + list
      + '<div class="sect"><h4>이렇게 해요</h4>'
      + '<p>내 돌 5개는 <b>나만 못 봐요</b>. 상대 돌과 마법진에 나온 돌을 세어 내 숫자를 추리해요.</p>'
      + '<p>외친 숫자가 내 손에 있으면 성공! 그 돌은 마법진에 공개돼요. 없으면 생명 1을 잃고 차례가 끝나요(1번은 주사위만큼).</p>'
      + '<p>성공하면 한 번 더 외칠 수 있어요. 공식 규칙은 <b>직전 숫자 이상</b>만 되고, 작은 숫자를 외치면 생명 1을 잃어요.</p>'
      + '<p>차례가 끝나면 더미에서 돌을 <b>5개까지</b> 채워요.</p>'
      + '</div>'
      + '<div class="sect"><h4>한 판이 끝나면</h4>'
      + '<p>돌을 다 쓴 사람 <b>+3점</b>. 상대의 마지막 생명을 가져간 사람 <b>+3점</b> + 모은 비밀 돌 1개당 1점.</p>'
      + '<p>스스로 생명을 잃으면 상대가 <b>+1점</b> + 그 사람의 비밀 돌만큼.</p>'
      + '<p><b>8점</b>을 먼저 모으면 우승!</p>'
      + '</div>'
      + '<div class="row" style="margin-top:12px">'
      + '<button class="btn ghost" data-act="close" style="flex:2">닫기</button>'
      + '<button class="btn ghost" data-act="homeConfirm" style="flex:1;color:var(--dim-2)">그만두기</button>'
      + '</div>'
      + '</div>');
  }

  function openHomeConfirm() {
    showSheet('<div class="sheet">'
      + '<h3>판을 그만둘까요?</h3>'
      + '<p class="lead">지금 모은 점수는 사라져요.</p>'
      + '<div class="row">'
      + '<button class="btn ghost" data-act="rules">아니요</button>'
      + '<button class="btn primary" data-act="home">🏠 그만두기</button>'
      + '</div></div>');
  }

  function openSlot(n) {
    var v = viewer();
    var row = Abraca.deduction(S, v)[n - 1];
    var probs = Abraca.handProbs(S, v);
    var extra = [];
    if (row.inOpp === 0) extra.push('상대 손에는 없어요');
    if (row.excluded) extra.push('이번 차례에 이미 빗나간 숫자예요');
    showSheet('<div class="sheet detail">'
      + '<h3>' + n + '번 돌은 몇 개?</h3>'
      + '<div class="bigrow">'
      + '<span class="kv"><b>' + row.total + '</b><span>전체</span></span>'
      + '<span class="kv"><b>' + row.onBoard + '</b><span>마법진</span></span>'
      + '<span class="kv"><b>' + row.inOpp + '</b><span>상대 손</span></span>'
      + '<span class="kv"><b>' + row.unknown + '</b><span>아직 모름</span></span>'
      + '</div>'
      + '<p class="lead">내 손 5개 중 하나가 <b>' + n + '번</b>일 확률은 <b>' + Math.round(probs[n] * 100) + '%</b>'
      + (extra.length ? '<br><small>' + extra.join(' · ') + '</small>' : '') + '</p>'
      + '<button class="btn ghost" data-act="close">닫기</button>'
      + '</div>');
  }

  function openContinue() {
    showSheet('<div class="sheet">'
      + '<h3>한 번 더 외칠까요?</h3>'
      + '<p class="lead">' + (S.easy
        ? '쉬운 규칙이라 아무 숫자나 이어서 외칠 수 있어요.'
        : '이제 <b>' + S.lastCast + '~8번</b>만 이어서 외칠 수 있어요.') + '<br>멈추면 더미에서 돌을 채우고 차례를 넘겨요.</p>'
      + '<div class="stack">'
      + '<button class="btn primary" data-act="continue">🔥 계속 외치기</button>'
      + '<button class="btn ghost" data-act="stop">✋ 멈추고 돌 채우기</button>'
      + '</div></div>');
  }

  function openRoundEnd() {
    var r = S.roundResult;
    if (!r) { return; }
    var w = r.winner;
    var reason = '';
    if (r.reason === 'empty') {
      reason = '<b>' + esc(S.names[w]) + '</b>가 손에 있던 돌을 <b>모두</b> 썼어요!';
    } else if (r.reason === 'oppDown') {
      reason = '<b>' + esc(S.names[w]) + '</b>가 ' + esc(S.names[1 - w]) + '의 마지막 생명을 가져갔어요!';
    } else {
      reason = '<b>' + esc(S.names[w]) + '</b>가 살아남았어요. ' + esc(S.names[1 - w]) + '가 스스로 생명을 잃었어요.';
    }
    if (r.reason !== 'empty' && r.secrets[w]) reason += '<br>모은 비밀 돌 ' + r.secrets[w] + '개만큼 보너스!';

    var rows = '';
    for (var p = 0; p < 2; p++) {
      var add = r.award[p];
      rows += '<div class="scoreline' + (p === w ? ' win' : '') + '">'
        + '<span class="nm">' + (p === w ? '🏅 ' : '') + esc(S.names[p]) + '</span>'
        + '<span class="add' + (add ? '' : ' zero') + '">' + (add ? '+' + add : '+0') + '</span>'
        + '<span class="tot">⭐ ' + S.vp[p] + '</span>'
        + '</div>';
    }
    var over = S.vp[0] >= Abraca.WIN_VP || S.vp[1] >= Abraca.WIN_VP;
    showSheet('<div class="sheet">'
      + '<h3>🎴 ' + r.round + '판 끝!</h3>'
      + '<p class="reason">' + reason + '</p>'
      + rows
      + '<div class="stack" style="margin-top:12px">'
      + '<button class="btn primary big" data-act="next">' + (over ? '🏆 최종 결과 보기' : '▶ 다음 판') + '</button>'
      + '</div></div>');
  }

  /* ---------- 연출 ---------- */

  function showStage(html) { stage.innerHTML = html; stage.hidden = false; }
  function hideStage() { stage.hidden = true; stage.innerHTML = ''; }

  function dieHTML(face, rolling) {
    var map = { 1: [4], 2: [0, 8], 3: [0, 4, 8] };
    var on = map[face] || [4];
    var cells = '';
    for (var i = 0; i < 9; i++) cells += '<i class="' + (on.indexOf(i) !== -1 ? 'on' : '') + '"></i>';
    return '<div class="die' + (rolling ? ' rolling' : '') + '">' + cells + '</div>';
  }

  function stageCast(p, sp) {
    return '<div class="stage-card">'
      + '<div class="stage-who"><b>' + esc(S.names[p]) + '</b>의 주문' + (S.mode === 'ai' && p === 1 ? ' 🤖' : '') + '</div>'
      + '<div class="stage-spell">' + gem(sp.n, 'l') + '<div class="txt"><b>' + sp.name + '</b><small>' + sp.emoji + ' ' + sp.tag + '</small></div></div>'
      + '<p class="stage-line">"' + sp.name + '!"</p>'
      + '<p class="stage-sub">화면을 누르면 넘어가요</p>'
      + '</div>';
  }

  function stageRolling() {
    var faces = [1, 2, 3];
    return '<div class="stage-card">' + '<div class="stage-who">주사위!</div>'
      + dieHTML(faces[Math.floor(Math.random() * 3)], true)
      + '<p class="stage-line">데굴데굴...</p></div>';
  }

  function stageRoll(face) {
    return '<div class="stage-card">'
      + '<div class="stage-who">주사위는 <b>' + face + '</b>!</div>'
      + dieHTML(face, false)
      + '<p class="stage-sub">화면을 누르면 넘어가요</p>'
      + '</div>';
  }

  function stageThink() {
    return '<div class="stage-card"><div class="stage-who"><b>' + esc(S.names[1]) + '</b></div>'
      + '<p class="stage-line">🤔 ... 생각 중 ...</p></div>';
  }

  function effectText(ev) {
    var me = ev.player;
    var opp = 1 - me;
    var meName = esc(S.names[me]);
    var oppName = esc(S.names[opp]);
    if (ev.kind === 'chainFail') {
      return meName + ' 생명 <em>-1</em> · 차례가 끝나요';
    }
    if (ev.kind === 'miss') {
      var dmg = -ev.hpDelta[me];
      var why = ev.roll !== null ? ' (1번 주문은 주사위 ' + ev.roll + '만큼!)' : '';
      return meName + ' 생명 <em>-' + dmg + '</em>' + why + ' · 차례가 끝나요';
    }
    switch (ev.spell) {
      case 1: return oppName + ' 생명 <em>-' + ev.roll + '</em> (주사위 ' + ev.roll + ')';
      case 2: return oppName + ' <em>-1</em> → ' + meName + ' <em class="up">+1</em>';
      case 3: return ev.hpDelta[me] > 0 ? meName + ' 생명 <em class="up">+' + ev.hpDelta[me] + '</em>'
        : meName + '은 이미 생명이 가득!';
      case 4: return ev.secret !== null && ev.secret !== undefined
        ? '비밀 돌은 <b>' + ev.secret + '</b>! 살아남으면 +1점'
        : '비밀 돌이 남아 있지 않아요';
      case 5:
      case 6:
      case 7: return oppName + ' 생명 <em>-1</em>';
      case 8: return ev.hpDelta[me] > 0 ? meName + ' 생명 <em class="up">+1</em>'
        : meName + '은 이미 생명이 가득!';
    }
    return '';
  }

  function stageResult(ev) {
    var p = ev.player;
    var sp = Abraca.spellOf(ev.spell);
    var head = '';
    if (ev.success) {
      head = '<div class="verdict good">✨ 성공!</div>'
        + '<div class="stage-line small">내 돌은 진짜 <b>' + ev.spell + '번</b>이었어요</div>';
    } else if (ev.kind === 'chainFail') {
      head = '<div class="verdict bad">😵 순서를 어겼어요</div>'
        + '<div class="stage-line small">' + (ev.chainFrom === null ? '' : '이어서는 <b>' + ev.chainFrom + '번 이상</b>만!') + '</div>';
    } else {
      head = '<div class="verdict bad">💨 빗나갔어요</div>'
        + '<div class="stage-line small"><b>' + ev.spell + '번</b>이 내 손에 없었어요</div>';
    }
    return '<div class="stage-card">'
      + '<div class="stage-who"><b>' + esc(S.names[p]) + '</b> · ' + (sp ? sp.name : '') + '</div>'
      + head
      + '<div class="stage-effect">' + effectText(ev) + '</div>'
      + '<p class="stage-sub">화면을 누르면 넘어가요</p>'
      + '</div>';
  }

  function floatOver(target, text, up) {
    try {
      var el = document.querySelector('[data-hp="' + target + '"]');
      if (!el || !el.getBoundingClientRect) return;
      var r = el.getBoundingClientRect();
      if (!r.width) return;
      var d = document.createElement('div');
      d.className = 'float' + (up ? ' up' : '');
      d.textContent = text;
      d.style.left = (r.left + r.width / 2) + 'px';
      d.style.top = (r.top + r.height / 2) + 'px';
      fx.appendChild(d);
      setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1300);
    } catch (e) {}
  }

  function react(ev) {
    if (!ev || !ev.hpDelta) return;
    if (ev.hpDelta[0] < 0) { floatOver(0, '' + ev.hpDelta[0], false); shakeApp(); }
    if (ev.hpDelta[1] < 0) { floatOver(1, '' + ev.hpDelta[1], false); shakeApp(); }
    if (ev.hpDelta[0] > 0) floatOver(0, '+' + ev.hpDelta[0], true);
    if (ev.hpDelta[1] > 0) floatOver(1, '+' + ev.hpDelta[1], true);
    if (ev.heals && ev.heals.length) sfx('heal');
    else if (ev.hits && ev.hits.length) sfx('bad');
    if (ev.success) sfx('good');
    if (ev.kind === 'miss' || ev.kind === 'chainFail') sfx('bad');
  }

  function shakeApp() {
    try {
      app.classList.remove('shake');
      void app.offsetWidth;
      app.classList.add('shake');
      setTimeout(function () { app.classList.remove('shake'); }, 460);
    } catch (e) {}
  }

  function sparkle(n) {
    try {
      for (var i = 0; i < n; i++) {
        var s = document.createElement('span');
        s.className = 'spark';
        s.textContent = ['✨', '⭐', '💫', '🌟'][i % 4];
        s.style.left = (20 + Math.random() * 60) + '%';
        s.style.top = (30 + Math.random() * 30) + '%';
        s.style.setProperty('--dx', (Math.random() * 120 - 60) + 'px');
        s.style.setProperty('--dy', (-40 - Math.random() * 90) + 'px');
        fx.appendChild(s);
        (function (node) { setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 950); })(s);
      }
    } catch (e) {}
  }

  /* ---------- 진행 ---------- */

  function lineFor(ev) {
    var me = S.names[ev.player];
    var sp = Abraca.spellOf(ev.spell);
    if (ev.kind === 'chainFail') return me + ': 순서 위반, 생명 -1';
    if (ev.kind === 'miss') return me + ': ' + ev.spell + '번 실패 → 생명 ' + ev.hpDelta[ev.player];
    if (ev.success) return me + ': ' + ev.spell + '번 ' + (sp ? sp.name : '') + ' 성공!';
    return '';
  }

  function recover(err) {
    try { if (window.console && console.error) console.error('[abraca]', err); } catch (e) {}
    busy = false; waver = null; sel = null;
    try { hideStage(); hideSheet(); } catch (e) {}
    try { paint(); } catch (e) {}
  }

  async function castFlow(n) {
    try { await runCast(n); } catch (err) { recover(err); }
  }

  async function runCast(n) {
    if (!S || S.phase !== 'cast' || busy) return;
    if (S.mode === 'ai' && S.turn === 1) return;
    if (!S.easy && S.lastCast !== null && n < S.lastCast) return;

    busy = true;
    sel = null;
    var me = S.turn;
    var sp = Abraca.spellOf(n);
    sfx('cast');
    showStage(stageCast(me, sp));
    await sleep(650);

    var ev = Abraca.cast(S, n);
    lastLine = lineFor(ev);

    if (ev.roll !== null) {
      var k;
      for (k = 0; k < 4; k++) { showStage(stageRolling()); sfx('die'); await sleep(150); }
      showStage(stageRoll(ev.roll));
      await sleep(520);
    }

    lastSlot = ev.stone || null;
    paint();
    showStage(stageResult(ev));
    react(ev);
    await sleep(ev.roll !== null ? 1600 : 1250);
    hideStage();
    lastSlot = null;
    busy = false;
    paint();

    afterCast(ev);
  }

  function afterCast(ev) {
    if (ev.next === 'roundEnd') { setTimeout(openRoundEnd, 240); return; }
    if (ev.next === 'turnEnd') { setTimeout(advance, 240); return; }
    if (ev.next === 'continue') { setTimeout(openContinue, 220); }
  }

  var aiRunning = false;
  async function aiTurn() {
    if (aiRunning) return;
    aiRunning = true;
    try { await runAi(); } catch (err) { recover(err); }
    finally { aiRunning = false; }
  }

  async function runAi() {
    if (!S || S.mode !== 'ai') return;
    busy = true;
    var guard = 0;
    while (S && S.phase === 'cast' && S.turn === 1 && guard++ < 40) {
      await sleep(700);
      var plan = Abraca.aiPlan(S);
      var n = plan ? plan.n : 1;
      var sp = Abraca.spellOf(n);
      showStage(stageThink());
      await sleep(520);
      showStage(stageCast(1, sp));
      sfx('cast');
      await sleep(780);

      var ev = Abraca.cast(S, n);
      lastLine = lineFor(ev);
      if (ev.roll !== null) {
        var k;
        for (k = 0; k < 4; k++) { showStage(stageRolling()); sfx('die'); await sleep(150); }
        showStage(stageRoll(ev.roll));
        await sleep(520);
      }
      lastSlot = ev.stone || null;
      paint();
      showStage(stageResult(ev));
      react(ev);
      await sleep(ev.roll !== null ? 1600 : 1300);
      hideStage();
      lastSlot = null;
      paint();

      if (ev.next === 'roundEnd') { busy = false; openRoundEnd(); return; }
      if (ev.next === 'turnEnd') break;
      if (!Abraca.aiWantsContinue(S)) {
        Abraca.stopTurn(S);
        lastLine = S.names[1] + ': 여기서 멈추고 돌을 채웠어요';
        paint();
        break;
      }
    }
    busy = false;
    advance();
  }

  function advance() {
    if (!S) return;
    if (S.phase === 'gameEnd') { paint(); return; }
    if (S.phase === 'roundEnd') { openRoundEnd(); return; }
    if (S.phase !== 'handoff') { paint(); return; }
    if (S.mode === 'ai') {
      Abraca.beginTurn(S);
      paint();
      if (S.turn === 1) { aiTurn(); }
      return;
    }
    paint();
    showVeil();
  }

  function startGame() {
    var names = opts.mode === 'ai'
      ? [opts.names[0] || '나', '피클']
      : [opts.names[0] || '아빠', opts.names[1] || '승민'];
    S = Abraca.createGame({ names: names, easy: opts.easy, mode: opts.mode });
    sel = null;
    busy = false;
    lastSlot = null;
    lastLine = '';
    hideVeil();
    hideSheet();
    hideStage();
    paint();
    sfx('start');
    if (S.mode === 'ai') {
      Abraca.beginTurn(S);
      lastLine = '내 돌 5개는 안 보여요. 상대 돌을 세어 추리해요!';
      paint();
    } else {
      showVeil();
    }
  }

  function nextRoundFlow() {
    hideSheet();
    var res = Abraca.nextRound(S);
    if (!res) return;
    paint();
    if (res.kind === 'gameEnd') { sfx('win'); sparkle(16); return; }
    sel = null;
    lastLine = res.round + '판 시작!';
    advance();
  }

  function stopNow() {
    hideSheet();
    if (!S) return;
    var ev = Abraca.stopTurn(S);
    lastLine = S.names[ev.player] + ': 멈추고 돌을 채웠어요';
    paint();
    advance();
  }

  /* ---------- 입력 ---------- */

  function pick(n) {
    if (!S || S.phase !== 'cast' || busy) return;
    if (S.turn !== viewer()) return;
    if (!S.easy && S.lastCast !== null && n < S.lastCast) { sfx('bad'); return; }
    sel = (sel === n) ? null : n;
    sfx('tap');
    paint();
  }

  function handle(act, data) {
    data = data || {};
    switch (act) {
      case 'mode':
        opts.mode = data.mode === 'ai' ? 'ai' : '2p';
        savePref('mode', opts.mode);
        paint();
        break;
      case 'easy':
        opts.easy = !opts.easy;
        savePref('easy', opts.easy ? '1' : '0');
        sfx('tap');
        paint();
        break;
      case 'hint':
        opts.hint = !opts.hint;
        savePref('hint', opts.hint ? '1' : '0');
        sfx('tap');
        paint();
        break;
      case 'sound':
        opts.sound = !opts.sound;
        savePref('sound', opts.sound ? '1' : '0');
        if (opts.sound) sfx('tap');
        paint();
        break;
      case 'start':
        startGame();
        break;
      case 'rules':
        openRules();
        break;
      case 'close':
        hideSheet();
        break;
      case 'begin':
        hideVeil();
        if (S) { Abraca.beginTurn(S); paint(); }
        sfx('tap');
        break;
      case 'pick':
        pick(parseInt(data.n, 10));
        break;
      case 'go':
        if (sel) castFlow(sel);
        break;
      case 'cancel':
        sel = null;
        paint();
        break;
      case 'slot':
        openSlot(parseInt(data.n, 10));
        break;
      case 'continue':
        hideSheet();
        sfx('tap');
        paint();
        break;
      case 'stop':
        stopNow();
        break;
      case 'next':
        nextRoundFlow();
        break;
      case 'again':
        startGame();
        break;
      case 'homeConfirm':
        openHomeConfirm();
        break;
      case 'home':
        S = null;
        lastLine = '';
        hideSheet(); hideVeil(); hideStage();
        paint();
        break;
      case 'skip':
        skipNow();
        break;
    }
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) {
      if (e.currentTarget === stage) skipNow();
      return;
    }
    var act = t.getAttribute('data-act');
    var data = {};
    if (t.dataset) { for (var k in t.dataset) data[k] = t.dataset[k]; }
    handle(act, data);
  }

  function onInput(e) {
    var t = e.target;
    if (!t || !t.dataset || t.dataset.name === undefined) return;
    var idx = parseInt(t.dataset.name, 10) === 1 ? 1 : 0;
    var val = String(t.value || '').slice(0, 8);
    opts.names[idx] = val;
    savePref('name' + idx, val);
  }

  function bind() {
    app.addEventListener('click', onClick);
    veil.addEventListener('click', onClick);
    sheet.addEventListener('click', onClick);
    stage.addEventListener('click', onClick);
    app.addEventListener('input', onInput);
  }

  function boot() {
    loadPrefs();
    bind();
    paint();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 테스트/점검용 손잡이
  window.AbracaApp = {
    handle: handle,
    paint: paint,
    options: opts,
    state: function () { return S; },
    setState: function (s) { S = s; },
    render: function () { paint(); return app.innerHTML; },
    busyState: function () { return busy; },
    _t: { effectText: effectText, stageResult: stageResult, stageCast: stageCast, stageRoll: stageRoll, dieHTML: dieHTML, lineFor: lineFor, openContinue: openContinue },
    html: {
      start: startHTML, game: gameHTML, end: endHTML, rulesSheet: function () { openRules(); return sheet.innerHTML; },
      slotSheet: function (n) { openSlot(n); return sheet.innerHTML; },
      roundEndSheet: function () { openRoundEnd(); return sheet.innerHTML; },
      veil: function () { showVeil(); return veil.innerHTML; }
    }
  };
})();
