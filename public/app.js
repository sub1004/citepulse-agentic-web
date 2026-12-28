/**
 * CitePulse AEO — Streamlined Self-Serve Frontend Controller
 * Hands-off global pSEO auditor with real server-side paywall unlock, live SVG badge embed, and contextual affiliates.
 */

(function () {
  function detectDefaultLang() {
    const saved = localStorage.getItem('cp_lang');
    if (saved === 'ko' || saved === 'en') return saved;
    return (navigator.language || '').toLowerCase().startsWith('ko') ? 'ko' : 'en';
  }

  function getSavedUnlockToken(hostname) {
    try {
      const map = JSON.parse(localStorage.getItem('cp_unlocks') || '{}');
      return map[String(hostname || '').toLowerCase()] || '';
    } catch {
      return '';
    }
  }

  function saveUnlockToken(hostname, token) {
    try {
      const map = JSON.parse(localStorage.getItem('cp_unlocks') || '{}');
      map[String(hostname || '').toLowerCase()] = token;
      localStorage.setItem('cp_unlocks', JSON.stringify(map));
    } catch {}
  }

  const state = {
    lang: detectDefaultLang(),
    view: 'audit',
    activeCodeTab: 'robots',
    robotsMode: 'balanced',
    currentReport: null,
    currentSimulation: null,
    currentAffiliates: [],
    currentScoreUrl: '',
    currentBadgeUrl: '',
    currentUnlockToken: '',
    recentAudits: [],
    pricing: {
      priceUsd: 14,
      priceKrw: 19000,
      liveLemonSqueezy: false,
      allowDemoUnlock: false
    }
  };

  function esc(str = '') {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function t(key) {
    const dict = window.CITEPULSE_I18N[state.lang] || window.CITEPULSE_I18N.en;
    return dict[key] || key;
  }

  function bi(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    return obj[state.lang] || obj.en || obj.ko || '';
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function scoreColor(score) {
    if (score >= 78) return '#10b981';
    if (score >= 52) return '#f59e0b';
    return '#f43f5e';
  }

  function applyStaticI18n() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });

    document.getElementById('langToggle').textContent =
      state.lang === 'ko' ? '🇰🇷 한국어 · EN' : '🇺🇸 EN · KO';
    document.getElementById('auditUrlInput').placeholder =
      state.lang === 'ko'
        ? 'https://stripe.com 또는 진단할 도메인 입력...'
        : 'Enter domain or URL (e.g. https://stripe.com)...';

    renderRecentAudits();
    if (state.currentReport) {
      renderReport(state.currentReport, state.currentSimulation, state.currentAffiliates);
    }
  }

  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll('.nav-tab[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
  }

  function renderRecentAudits() {
    const bar = document.getElementById('recentAuditsBar');
    const list = document.getElementById('recentAuditsList');
    if (!state.recentAudits || state.recentAudits.length === 0) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    list.innerHTML = state.recentAudits
      .slice(0, 6)
      .map(
        (item) => `
        <a href="/score/${encodeURIComponent(item.hostname)}" class="preset-pill" style="text-decoration:none">
          ${esc(item.hostname)} <strong style="color:${scoreColor(item.overallScore)}">${item.overallScore}</strong>
        </a>
      `
      )
      .join('');
  }

  function renderReport(report, simulation, affiliates = []) {
    state.currentReport = report;
    state.currentSimulation = simulation;
    state.currentAffiliates = affiliates;

    const host = report.normalizedHostname || report.hostname;
    const scorePath = `/score/${encodeURIComponent(host)}`;
    const badgePath = `/badge/${encodeURIComponent(host)}.svg`;
    state.currentScoreUrl = `${window.location.origin}${scorePath}`;
    state.currentBadgeUrl = `${window.location.origin}${badgePath}`;

    document.getElementById('emptyStateFeatures').classList.add('hidden');
    document.getElementById('reportContainer').classList.remove('hidden');

    document.getElementById('rptDomainBadge').textContent = `${host} (HTTP ${report.httpStatus || 200})`;
    document.getElementById('rptTimestamp').textContent = new Date(
      report.createdAt || report.fetchedAt
    ).toLocaleString(state.lang === 'ko' ? 'ko-KR' : 'en-US');

    const scoreLink = document.getElementById('openScorePageLink');
    scoreLink.href = state.currentUnlockToken
      ? `${scorePath}?unlock=${encodeURIComponent(state.currentUnlockToken)}`
      : scorePath;

    // Gauge Ring
    const circumference = 364.4;
    const offset = circumference - (report.overallScore / 100) * circumference;
    const ring = document.getElementById('scoreRingArc');
    ring.style.strokeDashoffset = String(offset);
    ring.style.stroke = scoreColor(report.overallScore);

    document.getElementById('overallScoreNum').textContent = report.overallScore;
    document.getElementById('overallGradeBadge').textContent = `Grade ${report.grade}`;

    const lift = Math.max(0, report.projectedScoreAfterFixes - report.overallScore);
    document.getElementById('projectedLiftBox').textContent =
      state.lang === 'ko'
        ? `✨ 4종 최적화 코드 적용 시 예상 점수: ${report.overallScore}점 → ${report.projectedScoreAfterFixes}점 (+${lift}점)`
        : `✨ Projected Score after 4-File Fix Pack: ${report.overallScore} → ${report.projectedScoreAfterFixes}/100 (+${lift} pts)`;

    const ext = report.extracted;
    document.getElementById('technicalQuickStats').innerHTML = `
      <span>⚡ ${report.responseTimeMs}ms</span>
      <span>📝 ${ext.content.wordCount} ${state.lang === 'ko' ? '단어(비-JS)' : 'non-JS words'}</span>
      <span>🧬 Schema: ${ext.schema.validBlocks}</span>
      <span>📄 llms.txt: ${report.llmsInspection.exists ? 'YES' : 'NO'}</span>
    `;

    // Engine Readiness Bars
    const engines = [
      { label: 'ChatGPT Search (OAI-SearchBot)', val: report.engineScores.chatgpt },
      { label: 'Perplexity AI (PerplexityBot)', val: report.engineScores.perplexity },
      { label: 'Claude Search & Agents (llms.txt)', val: report.engineScores.claude },
      { label: 'Google AI Overviews / Gemini', val: report.engineScores.googleAio }
    ];
    document.getElementById('engineBarsContainer').innerHTML = engines
      .map(
        (e) => `
        <div>
          <div class="engine-row-head">
            <span>${esc(e.label)}</span>
            <span style="color:${scoreColor(e.val)}">${e.val} / 100</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${e.val}%;background:${scoreColor(e.val)}"></div>
          </div>
        </div>
      `
      )
      .join('');

    // Priority Roadmap
    const roadmapEl = document.getElementById('roadmapList');
    if (!report.actionRoadmap || report.actionRoadmap.length === 0) {
      roadmapEl.innerHTML = `<div class="muted small">${
        state.lang === 'ko'
          ? '모든 핵심 AEO 진단 항목이 높은 수준으로 최적화되어 있습니다!'
          : 'All major AEO checkpoints are already well optimized!'
      }</div>`;
    } else {
      roadmapEl.innerHTML = report.actionRoadmap
        .map(
          (item) => `
          <div class="roadmap-item">
            <div>
              <div class="roadmap-top">
                <strong class="small">${esc(bi(item.title))}</strong>
                <span class="gain-pill">+${item.potentialGain} pts</span>
              </div>
              <p class="muted small" style="margin-top:6px">${esc(bi(item.detail))}</p>
            </div>
            ${
              item.fixTab
                ? `<button type="button" class="text-link-btn jump-fix-btn" data-jump="${esc(item.fixTab)}" style="text-align:left">
                    ${state.lang === 'ko' ? '코드 미리보기 →' : 'Preview Auto-Fix File →'}
                  </button>`
                : ''
            }
          </div>
        `
        )
        .join('');

      roadmapEl.querySelectorAll('.jump-fix-btn').forEach((btn) => {
        btn.onclick = () => {
          state.activeCodeTab = btn.getAttribute('data-jump');
          renderCodeStudio();
          document.getElementById('codeStudioCard').scrollIntoView({ behavior: 'smooth' });
        };
      });
    }

    renderCodeStudio();
    renderBadgeEmbed(host, report.overallScore);
    renderAffiliates(affiliates);
    renderSimulation(simulation);
    renderCrawlerMatrix(report.crawlerMatrix);
    renderPillars(report.pillars);
  }

  function renderCodeStudio() {
    const report = state.currentReport;
    if (!report) return;

    const host = report.normalizedHostname || report.hostname;
    const isUnlocked = Boolean(report.packUnlocked);

    document.querySelectorAll('.code-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.codetab === state.activeCodeTab);
    });

    document.getElementById('robotsPolicyBar').classList.toggle('hidden', state.activeCodeTab !== 'robots');

    const pack = report.generatedPack || {};
    let code = '';
    let hint = '';

    if (state.activeCodeTab === 'robots') {
      code = state.robotsMode === 'max' ? pack.robotsMaxVisibility : pack.robotsBalanced;
      hint =
        state.lang === 'ko'
          ? `배포 위치: ${report.origin}/robots.txt`
          : `Deploy at: ${report.origin}/robots.txt`;
    } else if (state.activeCodeTab === 'llms') {
      code = pack.llmsTxt;
      hint =
        state.lang === 'ko'
          ? `배포 위치: ${report.origin}/llms.txt (AI 에이전트 v2 마크다운 맵)`
          : `Deploy at: ${report.origin}/llms.txt (v2 Markdown site map for AI agents)`;
    } else if (state.activeCodeTab === 'jsonld') {
      code = pack.jsonLdHtml;
      hint =
        state.lang === 'ko'
          ? '적용 위치: HTML <head> 내부에 삽입'
          : 'Paste directly inside your HTML <head>';
    } else {
      code = pack.answerCapsuleHtml;
      hint =
        state.lang === 'ko'
          ? '적용 위치: <main> 본문 상단/하단에 삽입 (비-JS RAG 추출 극대화)'
          : 'Embed inside <main> for high-confidence non-JS RAG citations';
    }

    document.getElementById('codeInstallHint').textContent = hint;
    document.getElementById('generatedCodeViewer').textContent = code || '';

    const statusBadge = document.getElementById('packStatusBadge');
    const unlockedBtns = document.getElementById('unlockedActionBtns');
    const paywallBox = document.getElementById('studioPaywallBox');

    if (isUnlocked) {
      statusBadge.className = 'likelihood-badge like-high';
      statusBadge.textContent = state.lang === 'ko' ? '✓ 잠금 해제 완료' : '✓ UNLOCKED';
      unlockedBtns.classList.remove('hidden');
      paywallBox.classList.add('hidden');
      document.getElementById('downloadBundleLink').href =
        `/api/reports/${encodeURIComponent(report.id)}/bundle?unlock=${encodeURIComponent(state.currentUnlockToken)}`;
    } else {
      statusBadge.className = 'likelihood-badge like-medium';
      statusBadge.textContent = state.lang === 'ko' ? '🔒 미리보기' : '🔒 PREVIEW';
      unlockedBtns.classList.add('hidden');
      paywallBox.classList.remove('hidden');

      const priceLabel =
        state.lang === 'ko'
          ? `$${state.pricing.priceUsd} (약 ₩${state.pricing.priceKrw.toLocaleString()}) 1회 결제`
          : `$${state.pricing.priceUsd} One-Time`;
      document.getElementById('paywallHeadline').textContent =
        state.lang === 'ko'
          ? `🔓 ${host} 맞춤 4종 코드팩 전체 잠금 해제`
          : `🔓 Unlock Complete 4-File Production Fix Pack for ${host}`;
      document.getElementById('unlockPackBtn').textContent =
        state.lang === 'ko'
          ? `전체 코드팩 잠금 해제 — ${priceLabel}`
          : `Unlock Full Pack — ${priceLabel}`;
      const canBuy = state.pricing.liveLemonSqueezy;
      const demo = state.pricing.allowDemoUnlock;
      const buy = document.getElementById('unlockPackBtn');
      buy.disabled = !canBuy && !demo;
      document.getElementById('unlockEmailInput').hidden = !canBuy;
      if (!canBuy) buy.textContent = demo
        ? (state.lang === 'ko' ? '무료 데모 열기' : 'Open free demo')
        : (state.lang === 'ko' ? '판매 준비 중' : 'Checkout unavailable');
      document.getElementById('paywallGatewayNote').textContent = canBuy
        ? state.lang === 'ko'
          ? 'Lemon Squeezy 안전 결제 · 즉시 다운로드 · 월 구독 없음'
          : 'Secure checkout via Lemon Squeezy · Instant download · No subscription'
        : demo ? (state.lang === 'ko' ? '체험용 · 결제되지 않습니다' : 'Preview only · No charge')
          : (state.lang === 'ko' ? '무료 진단은 계속 이용할 수 있습니다.' : 'Free audits remain available.');
    }
  }

  function renderBadgeEmbed(host, score) {
    document.getElementById('liveBadgeImg').src = `/badge/${encodeURIComponent(host)}.svg?t=${Date.now()}`;
    const htmlCode = `<a href="${state.currentScoreUrl}" target="_blank" rel="noopener"><img src="${state.currentBadgeUrl}" alt="${host} AI Search AEO Score ${score}/100" height="28" /></a>`;
    const mdCode = `[![${host} AEO Score ${score}/100](${state.currentBadgeUrl})](${state.currentScoreUrl})`;
    document.getElementById('spaBadgeHtml').value = htmlCode;
    document.getElementById('spaBadgeMd').value = mdCode;
  }

  function renderAffiliates(affiliates) {
    const card = document.getElementById('affiliateSectionCard');
    const grid = document.getElementById('affiliateCardsGrid');
    if (!affiliates || affiliates.length === 0) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    grid.innerHTML = affiliates
      .map(
        (a) => `
        <div class="affiliate-card">
          <span class="hero-eyebrow" style="margin-bottom:8px">${esc(a.badge)}</span>
          <h4 style="font-size:1rem;margin-bottom:6px">${esc(a.name)}</h4>
          <p class="muted small" style="margin-bottom:14px">${esc(bi(a.pitch))}</p>
          <a href="${esc(a.trackUrl)}" target="_blank" rel="sponsored noopener noreferrer" class="secondary-btn small-btn" style="display:inline-block;text-decoration:none">${esc(bi(a.cta))}</a>
        </div>
      `
      )
      .join('');
  }

  function renderSimulation(sim) {
    if (!sim || !state.currentReport) return;
    document.getElementById('simQueryInput').value = sim.query || '';

    const badge = document.getElementById('simLikelihoodBadge');
    const level = (sim.citationLikelihood || 'medium').toLowerCase();
    badge.className = `likelihood-badge like-${level}`;
    const labelMap = {
      high: state.lang === 'ko' ? '인용 확률: 높음 (HIGH)' : 'Citation Odds: HIGH',
      medium: state.lang === 'ko' ? '인용 확률: 보통 (MEDIUM)' : 'Citation Odds: MEDIUM',
      low: state.lang === 'ko' ? '인용 확률: 낮음 (LOW)' : 'Citation Odds: LOW'
    };
    badge.textContent = labelMap[level] || level.toUpperCase();

    const formatted = esc(sim.simulatedAnswer || '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    document.getElementById('simAnswerText').innerHTML = formatted;

    const blindList = document.getElementById('simBlindSpotsList');
    if (!sim.blindSpots || sim.blindSpots.length === 0) {
      blindList.innerHTML = `<li>${
        state.lang === 'ko'
          ? '심각한 크롤러 차단 또는 구조적 사각지대가 감지되지 않았습니다.'
          : 'No critical crawler blocks or structural blind spots detected.'
      }</li>`;
    } else {
      blindList.innerHTML = sim.blindSpots.map((b) => `<li>${esc(bi(b))}</li>`).join('');
    }

    const snippet = state.currentReport.extracted.content.ragPreviewSnippet;
    document.getElementById('rawRagSnippetBox').textContent =
      snippet ||
      (state.lang === 'ko'
        ? '[경고] 비-JS HTML에서 추출된 본문 텍스트가 거의 없습니다.'
        : '[Warning] Almost zero server-rendered text found in raw HTML.');
  }

  function renderCrawlerMatrix(crawlerMatrix) {
    const renderBotRows = (bots) =>
      bots
        .map((b) => {
          let cls = 'status-allow-imp';
          let label = state.lang === 'ko' ? '기본 허용' : 'Implicit Allow';
          if (!b.allowed) {
            cls = 'status-block';
            label =
              b.mode === 'explicit_block'
                ? state.lang === 'ko'
                  ? '명시적 차단'
                  : 'Blocked'
                : state.lang === 'ko'
                  ? '와일드카드 차단'
                  : 'Wildcard Block';
          } else if (b.mode === 'explicit_allow') {
            cls = 'status-allow-exp';
            label = state.lang === 'ko' ? '명시적 허용' : 'Explicit Allow';
          }
          return `
            <div class="bot-item">
              <div>
                <div class="bot-name">${esc(b.agent)} <span class="muted small">· ${esc(b.engine)}</span></div>
                <div class="bot-sub">${esc(bi(b.desc))}</div>
              </div>
              <span class="bot-status ${cls}">${esc(label)}</span>
            </div>
          `;
        })
        .join('');

    const searchBots = crawlerMatrix.matrix.filter((b) => b.category === 'search');
    const trainingBots = crawlerMatrix.matrix.filter((b) => b.category === 'training');
    document.getElementById('searchBotsTable').innerHTML = renderBotRows(searchBots);
    document.getElementById('trainingBotsTable').innerHTML = renderBotRows(trainingBots);
  }

  function renderPillars(pillars) {
    const iconFor = (st) => (st === 'pass' ? '✅' : st === 'warn' ? '⚠️' : '❌');
    document.getElementById('pillarsAccordion').innerHTML = pillars
      .map(
        (p) => `
        <div class="pillar-box">
          <div class="pillar-head">
            <strong>${esc(bi(p.name))}</strong>
            <strong style="color:${scoreColor((p.score / p.maxScore) * 100)}">${p.score} / ${p.maxScore} pts</strong>
          </div>
          <div class="check-list">
            ${p.checks
              .map(
                (c) => `
              <div class="check-row">
                <div class="check-left">
                  <span>${iconFor(c.status)}</span>
                  <div>
                    <div class="strong">${esc(bi(c.title))}</div>
                    <div class="muted small">${esc(bi(c.detail))}</div>
                  </div>
                </div>
                <span class="check-pts">${c.points}/${c.maxPoints}</span>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `
      )
      .join('');
  }

  // ==================== API ACTIONS ====================
  async function runAudit(url, rawHtml = '') {
    const errEl = document.getElementById('auditError');
    const loadingEl = document.getElementById('auditLoading');
    const btn = document.getElementById('auditSubmitBtn');

    errEl.classList.add('hidden');
    loadingEl.classList.remove('hidden');
    btn.disabled = true;

    // Extract normalized hostname guess to see if user already unlocked this domain locally
    let hostGuess = '';
    try {
      const normalized = /^https?:\/\//i.test(url) ? url : 'https://' + url;
      hostGuess = new URL(normalized).hostname.replace(/^www\./, '').toLowerCase();
    } catch {}
    const savedToken = getSavedUnlockToken(hostGuess);

    try {
      const resp = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, rawHtml, unlockToken: savedToken })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Audit failed.');

      state.pricing = { ...state.pricing, ...(data.pricing || {}) };
      state.currentUnlockToken = data.report.packUnlocked ? savedToken : '';
      renderReport(data.report, data.simulation, data.affiliates || []);

      // Refresh indexed count & recent domains
      const bootResp = await fetch('/api/bootstrap');
      if (bootResp.ok) {
        const bootData = await bootResp.json();
        document.getElementById('indexedCountBadge').textContent = String(bootData.indexedDomains || 0);
        state.recentAudits = bootData.recentAudits || [];
        renderRecentAudits();
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      loadingEl.classList.add('hidden');
      btn.disabled = false;
    }
  }

  async function handleUnlockClick() {
    if (!state.currentReport) return;
    const btn = document.getElementById('unlockPackBtn');
    const host = state.currentReport.normalizedHostname || state.currentReport.hostname;
    const email = (document.getElementById('unlockEmailInput').value || '').trim();

    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = state.lang === 'ko' ? '결제 세션 생성 중...' : 'Creating secure checkout...';

    try {
      const resp = await fetch('/api/unlock/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostname: host,
          reportId: state.currentReport.id,
          email,
          currency: 'USD'
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Checkout failed.');

      if (data.mode === 'lemonsqueezy' && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }

      // Demo sandbox instant unlock -> re-fetch full unredacted report!
      if (data.token) {
        saveUnlockToken(host, data.token);
        state.currentUnlockToken = data.token;
        const rResp = await fetch(
          `/api/reports/${encodeURIComponent(state.currentReport.id)}?unlock=${encodeURIComponent(data.token)}`
        );
        const rData = await rResp.json();
        if (rResp.ok) {
          renderReport(rData.report, rData.simulation, rData.affiliates || []);
          showToast(
            state.lang === 'ko'
              ? '🎉 전체 4종 최적화 코드팩 잠금이 해제되었습니다!'
              : '🎉 Complete 4-file Fix Pack unlocked!'
          );
        }
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  async function handleCompareSubmit(e) {
    e.preventDefault();
    const yourUrl = document.getElementById('compYourUrl').value.trim();
    const competitorUrl = document.getElementById('compTargetUrl').value.trim();
    if (!yourUrl || !competitorUrl) return;

    const loading = document.getElementById('compareLoading');
    const out = document.getElementById('compareResultBox');
    const btn = document.getElementById('compareSubmitBtn');

    loading.classList.remove('hidden');
    out.classList.add('hidden');
    btn.disabled = true;

    try {
      const resp = await fetch('/api/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ yourUrl, competitorUrl })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Comparison failed.');

      const { yours, competitor, battlecard } = data;
      const winText =
        battlecard.winner === 'yours'
          ? state.lang === 'ko'
            ? `🎉 자사 사이트가 +${battlecard.scoreDelta}점 앞서고 있습니다!`
            : `🎉 Your site leads by +${battlecard.scoreDelta} pts!`
          : battlecard.winner === 'competitor'
            ? state.lang === 'ko'
              ? `⚠️ 경쟁사가 ${Math.abs(battlecard.scoreDelta)}점 더 높습니다 — AI 추천을 빼앗길 위험이 있습니다.`
              : `⚠️ Competitor leads by ${Math.abs(battlecard.scoreDelta)} pts — high risk of losing AI citations.`
            : state.lang === 'ko'
              ? '동점입니다!'
              : 'Tied score!';

      out.innerHTML = `
        <div class="lift-banner" style="margin-bottom:16px;text-align:center;font-size:0.96rem">${esc(winText)}</div>
        <div class="battle-scoreboard">
          <div class="battle-side ${battlecard.winner === 'yours' ? 'battle-winner' : ''}">
            <div class="muted small">${state.lang === 'ko' ? '내 사이트' : 'Your Site'}</div>
            <h3><a href="/score/${encodeURIComponent(yours.normalizedHostname || yours.hostname)}" style="color:inherit">${esc(yours.hostname)}</a></h3>
            <div class="score-number" style="color:${scoreColor(yours.overallScore)};margin:8px 0">${yours.overallScore}</div>
            <div class="small muted">Grade ${yours.grade} · Projected ${yours.projectedScoreAfterFixes}</div>
          </div>
          <div class="battle-side ${battlecard.winner === 'competitor' ? 'battle-winner' : ''}">
            <div class="muted small">${state.lang === 'ko' ? '경쟁사' : 'Competitor'}</div>
            <h3><a href="/score/${encodeURIComponent(competitor.normalizedHostname || competitor.hostname)}" style="color:inherit">${esc(competitor.hostname)}</a></h3>
            <div class="score-number" style="color:${scoreColor(competitor.overallScore)};margin:8px 0">${competitor.overallScore}</div>
            <div class="small muted">Grade ${competitor.grade}</div>
          </div>
        </div>

        <div class="pillar-box">
          <h4 style="margin-bottom:12px">${state.lang === 'ko' ? '영역별 점수 격차 비교' : '5-Pillar Gap Breakdown'}</h4>
          <div class="check-list">
            ${battlecard.pillarGaps
              .map((g) => {
                const sign = g.delta > 0 ? `+${g.delta}` : String(g.delta);
                const col = g.delta > 0 ? '#10b981' : g.delta < 0 ? '#f43f5e' : '#94a3b8';
                return `
                  <div class="check-row">
                    <span><strong>${esc(bi(g.name))}</strong></span>
                    <span>
                      ${g.yourScore} vs ${g.competitorScore} (/${g.maxScore})
                      <strong style="color:${col};margin-left:8px">${sign}</strong>
                    </span>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
      out.classList.remove('hidden');
    } catch (err) {
      showToast(err.message);
    } finally {
      loading.classList.add('hidden');
      btn.disabled = false;
    }
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab[data-view]').forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.view);
    });

    document.getElementById('brandHomeLink').onclick = (e) => {
      e.preventDefault();
      switchView('audit');
    };

    document.getElementById('langToggle').onclick = () => {
      state.lang = state.lang === 'ko' ? 'en' : 'ko';
      localStorage.setItem('cp_lang', state.lang);
      applyStaticI18n();
    };

    document.getElementById('toggleRawHtmlBtn').onclick = () => {
      document.getElementById('rawHtmlDrawer').classList.toggle('hidden');
    };

    document.querySelectorAll('.preset-pill[data-url]').forEach((pill) => {
      pill.onclick = () => {
        const u = pill.getAttribute('data-url');
        document.getElementById('auditUrlInput').value = u;
        runAudit(u, '');
      };
    });

    document.getElementById('auditForm').onsubmit = (e) => {
      e.preventDefault();
      const url = document.getElementById('auditUrlInput').value.trim();
      const rawHtml = document.getElementById('rawHtmlInput').value.trim();
      if (url) runAudit(url, rawHtml);
    };

    document.querySelectorAll('.code-tab').forEach((btn) => {
      btn.onclick = () => {
        state.activeCodeTab = btn.dataset.codetab;
        renderCodeStudio();
      };
    });

    document.querySelectorAll('input[name="robotsMode"]').forEach((radio) => {
      radio.onchange = () => {
        state.robotsMode = radio.value;
        renderCodeStudio();
      };
    });

    document.getElementById('unlockPackBtn').onclick = handleUnlockClick;

    document.getElementById('copyCodeBtn').onclick = async () => {
      const text = document.getElementById('generatedCodeViewer').textContent;
      await navigator.clipboard.writeText(text);
      showToast(state.lang === 'ko' ? '✅ 코드가 복사되었습니다!' : '✅ Copied to clipboard!');
    };

    document.getElementById('downloadSingleFileBtn').onclick = () => {
      if (!state.currentReport?.packUnlocked) return;
      const text = document.getElementById('generatedCodeViewer').textContent;
      const filenames = {
        robots: 'robots.txt',
        llms: 'llms.txt',
        jsonld: 'aeo-schema.jsonld.html',
        capsule: 'aeo-answer-capsule.html'
      };
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filenames[state.activeCodeTab] || 'aeo-fix.txt';
      a.click();
      URL.revokeObjectURL(a.href);
    };

    document.getElementById('copyBadgeHtmlBtn').onclick = async () => {
      await navigator.clipboard.writeText(document.getElementById('spaBadgeHtml').value);
      showToast(state.lang === 'ko' ? '✅ HTML 배지 코드 복사 완료!' : '✅ HTML badge copied!');
    };

    document.getElementById('copyBadgeMdBtn').onclick = async () => {
      await navigator.clipboard.writeText(document.getElementById('spaBadgeMd').value);
      showToast(state.lang === 'ko' ? '✅ Markdown 배지 코드 복사 완료!' : '✅ Markdown badge copied!');
    };

    document.getElementById('shareReportBtn').onclick = async () => {
      if (!state.currentScoreUrl) return;
      await navigator.clipboard.writeText(state.currentScoreUrl);
      showToast(`🔗 ${state.currentScoreUrl}`);
    };

    document.getElementById('printReportBtn').onclick = () => window.print();

    document.getElementById('runSimBtn').onclick = async () => {
      if (!state.currentReport) return;
      const query = document.getElementById('simQueryInput').value.trim();
      const resp = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportId: state.currentReport.id, query })
      });
      const data = await resp.json();
      if (resp.ok) {
        state.currentSimulation = data.offline;
        renderSimulation(data.offline);
      }
    };

    document.getElementById('runLiveLlmBtn').onclick = async () => {
      if (!state.currentReport) return;
      const apiKey = document.getElementById('byokApiKey').value.trim();
      if (!apiKey) {
        showToast(state.lang === 'ko' ? 'API 키를 입력해 주세요.' : 'Please enter an API key.');
        return;
      }
      const provider = document.getElementById('byokProvider').value;
      const query = document.getElementById('simQueryInput').value.trim();
      const box = document.getElementById('liveLlmResultBox');
      box.classList.remove('hidden');
      box.textContent = state.lang === 'ko' ? '실제 LLM 응답 조회 중...' : 'Querying live LLM...';

      try {
        const resp = await fetch('/api/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reportId: state.currentReport.id, query, provider, apiKey })
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'LLM call failed');
        box.innerHTML = `<div class="sim-label">${esc(data.liveLlm.provider)}</div><div>${esc(data.liveLlm.answer)}</div>`;
      } catch (err) {
        box.textContent = `Error: ${err.message}`;
      }
    };

    document.getElementById('compareForm').onsubmit = handleCompareSubmit;
  }

  async function init() {
    bindEvents();
    if (window.location.hash === '#compare') {
      switchView('compare');
    }
    try {
      const resp = await fetch('/api/bootstrap');
      if (resp.ok) {
        const data = await resp.json();
        state.pricing = { ...state.pricing, ...(data.pricing || {}) };
        state.recentAudits = data.recentAudits || [];
        document.getElementById('indexedCountBadge').textContent = String(data.indexedDomains || 0);
      }
    } catch {}
    applyStaticI18n();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
