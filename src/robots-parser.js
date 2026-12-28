/**
 * CitePulse AEO — RFC 9309 robots.txt Parser & 2026 AI Crawler Policy Engine
 * Distinguishes Live AI Search/Citation bots from Foundation Model Training scrapers.
 */

const AI_BOTS = [
  // Category: search (Live Citation & Referral Traffic — CRITICAL to ALLOW for AEO)
  {
    agent: 'OAI-SearchBot',
    vendor: 'OpenAI',
    engine: 'ChatGPT Search',
    category: 'search',
    critical: true,
    desc: {
      ko: 'ChatGPT 실시간 웹 검색 인덱싱 및 출처 링크 인용 봇',
      en: 'Indexes pages for live citations & referral links in ChatGPT Search'
    }
  },
  {
    agent: 'ChatGPT-User',
    vendor: 'OpenAI',
    engine: 'ChatGPT Live Browse',
    category: 'search',
    critical: true,
    desc: {
      ko: '사용자가 ChatGPT에서 직접 질문할 때 실시간 페이지를 조회하는 에이전트',
      en: 'Fetches live web pages during active user queries in ChatGPT'
    }
  },
  {
    agent: 'PerplexityBot',
    vendor: 'Perplexity AI',
    engine: 'Perplexity Answer Engine',
    category: 'search',
    critical: true,
    desc: {
      ko: 'Perplexity 답변 하단 각주·출처 카드 노출을 결정하는 핵심 검색 봇',
      en: 'Primary indexer driving numbered source citations in Perplexity answers'
    }
  },
  {
    agent: 'Claude-SearchBot',
    vendor: 'Anthropic',
    engine: 'Claude Web Search',
    category: 'search',
    critical: true,
    desc: {
      ko: 'Claude 실시간 웹 검색 및 인용 링크 생성용 검색 봇',
      en: 'Powers live web search and cited answers inside Anthropic Claude'
    }
  },
  {
    agent: 'Googlebot',
    vendor: 'Google',
    engine: 'Google Search & AI Overviews',
    category: 'search',
    critical: true,
    desc: {
      ko: '구글 검색 및 AI Overviews(SGE) 요약 카드 노출에 필수적인 기본 크롤러',
      en: 'Required for both classic Google Search rankings and Google AI Overviews'
    }
  },
  {
    agent: 'Applebot',
    vendor: 'Apple',
    engine: 'Siri & Spotlight Search',
    category: 'search',
    critical: false,
    desc: {
      ko: 'Apple Siri 및 Spotlight 실시간 검색 결과 제공 크롤러',
      en: 'Indexes web results for Siri, Spotlight, and Safari suggestions'
    }
  },

  // Category: training (Foundation Model Weights — Optional trade-off between IP protection & parametric brand recall)
  {
    agent: 'GPTBot',
    vendor: 'OpenAI',
    engine: 'GPT Foundation Training',
    category: 'training',
    critical: false,
    desc: {
      ko: '차세대 GPT 파운데이션 모델 사전학습 데이터 수집 봇 (차단해도 ChatGPT 검색은 가능)',
      en: 'Crawls content for future GPT model pretraining (separate from OAI-SearchBot)'
    }
  },
  {
    agent: 'ClaudeBot',
    vendor: 'Anthropic',
    engine: 'Claude Model Training',
    category: 'training',
    critical: false,
    desc: {
      ko: 'Claude 파운데이션 모델 학습용 크롤러',
      en: 'Collects public web text for Anthropic foundation model training'
    }
  },
  {
    agent: 'Google-Extended',
    vendor: 'Google',
    engine: 'Gemini Model Training',
    category: 'training',
    critical: false,
    desc: {
      ko: 'Gemini 모델 학습 참여 제어 토큰 (Google 검색 순위에는 영향 없음)',
      en: 'Controls Gemini model training usage without affecting Google Search indexing'
    }
  },
  {
    agent: 'Applebot-Extended',
    vendor: 'Apple',
    engine: 'Apple Intelligence Training',
    category: 'training',
    critical: false,
    desc: {
      ko: 'Apple Intelligence 생성형 AI 학습 제어 토큰',
      en: 'Controls whether Apple uses site content to train Apple Intelligence models'
    }
  },
  {
    agent: 'CCBot',
    vendor: 'Common Crawl',
    engine: 'Open LLM Dataset',
    category: 'training',
    critical: false,
    desc: {
      ko: '다수의 오픈소스/상용 LLM 사전학습에 쓰이는 Common Crawl 수집 봇',
      en: 'Open web archive used as pretraining corpus by many commercial & open LLMs'
    }
  }
];

function patternToRegex(pattern) {
  let clean = pattern.trim();
  const endAnchored = clean.endsWith('$');
  if (endAnchored) {
    clean = clean.slice(0, -1);
  }
  const escaped = clean
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp('^' + escaped + (endAnchored ? '$' : ''));
}

/**
 * Parses raw robots.txt content into user-agent rule groups and sitemaps.
 */
function parseRobotsTxt(content) {
  if (!content || typeof content !== 'string') {
    return { exists: false, groups: [], sitemaps: [], rawLength: 0 };
  }

  const lines = content.split(/\r?\n/);
  const groups = [];
  const sitemaps = [];
  let currentAgents = [];
  let currentRules = [];
  let seenRuleInGroup = false;

  const flushGroup = () => {
    if (currentAgents.length > 0) {
      groups.push({
        agents: currentAgents.map((a) => a.toLowerCase()),
        rules: currentRules
      });
    }
    currentAgents = [];
    currentRules = [];
    seenRuleInGroup = false;
  };

  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf('#');
    const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      if (seenRuleInGroup) {
        flushGroup();
      }
      if (value) {
        currentAgents.push(value);
      }
    } else if (directive === 'allow' || directive === 'disallow') {
      if (currentAgents.length === 0) {
        currentAgents.push('*');
      }
      seenRuleInGroup = true;
      currentRules.push({
        type: directive,
        pattern: value,
        specificity: value.replace(/\*/g, '').length
      });
    } else if (directive === 'sitemap') {
      if (value) sitemaps.push(value);
    }
  }
  flushGroup();

  return {
    exists: true,
    groups,
    sitemaps: [...new Set(sitemaps)],
    rawLength: content.length
  };
}

function matchRulesForPath(rules, targetPath) {
  let bestMatch = null;
  for (const rule of rules) {
    // Empty Disallow: means allow everything
    if (rule.type === 'disallow' && rule.pattern === '') {
      continue;
    }
    if (rule.pattern === '') {
      continue;
    }
    try {
      const regex = patternToRegex(rule.pattern);
      if (regex.test(targetPath)) {
        if (
          !bestMatch ||
          rule.specificity > bestMatch.specificity ||
          (rule.specificity === bestMatch.specificity && rule.type === 'allow')
        ) {
          bestMatch = rule;
        }
      }
    } catch {
      // Ignore malformed regex pattern
    }
  }
  return bestMatch;
}

/**
 * Evaluates access status for a single user-agent against targetPath.
 */
function evaluateAgentAccess(parsedRobots, agentName, targetPath = '/') {
  if (!parsedRobots || !parsedRobots.exists) {
    return {
      allowed: true,
      mode: 'no_robots_txt',
      matchedAgent: null,
      matchedRule: null
    };
  }

  const lowerAgent = agentName.toLowerCase();
  // RFC 9309: Specific user-agent groups override '*' wildcard groups entirely!
  const specificRules = [];
  const wildcardRules = [];

  for (const group of parsedRobots.groups) {
    if (group.agents.some((a) => a === lowerAgent || (a !== '*' && lowerAgent.startsWith(a)))) {
      specificRules.push(...group.rules);
    } else if (group.agents.includes('*')) {
      wildcardRules.push(...group.rules);
    }
  }

  if (specificRules.length > 0) {
    const match = matchRulesForPath(specificRules, targetPath);
    if (!match) {
      // Group exists for agent with empty Disallow: -> explicitly allowed
      return {
        allowed: true,
        mode: 'explicit_allow',
        matchedAgent: agentName,
        matchedRule: 'Allow (empty Disallow)'
      };
    }
    return {
      allowed: match.type === 'allow',
      mode: match.type === 'allow' ? 'explicit_allow' : 'explicit_block',
      matchedAgent: agentName,
      matchedRule: `${match.type === 'allow' ? 'Allow' : 'Disallow'}: ${match.pattern}`
    };
  }

  if (wildcardRules.length > 0) {
    const match = matchRulesForPath(wildcardRules, targetPath);
    if (match && match.type === 'disallow') {
      return {
        allowed: false,
        mode: 'wildcard_block',
        matchedAgent: '*',
        matchedRule: `Disallow: ${match.pattern}`
      };
    }
  }

  return {
    allowed: true,
    mode: 'implicit_allow',
    matchedAgent: '*',
    matchedRule: null
  };
}

/**
 * Evaluates full 2026 AI Crawler Matrix for a URL path.
 */
function evaluateAiCrawlerMatrix(robotsContent, robotsFetchedOk, targetPath = '/') {
  const parsed = robotsFetchedOk ? parseRobotsTxt(robotsContent) : { exists: false, groups: [], sitemaps: [] };

  const matrix = AI_BOTS.map((bot) => {
    const res = evaluateAgentAccess(parsed, bot.agent, targetPath);
    return {
      ...bot,
      ...res
    };
  });

  const searchBots = matrix.filter((b) => b.category === 'search');
  const trainingBots = matrix.filter((b) => b.category === 'training');

  const allowedSearchBots = searchBots.filter((b) => b.allowed);
  const explicitSearchBots = searchBots.filter((b) => b.mode === 'explicit_allow');
  const blockedCriticalSearchBots = searchBots.filter((b) => b.critical && !b.allowed);
  const explicitTrainingPolicies = trainingBots.filter(
    (b) => b.mode === 'explicit_allow' || b.mode === 'explicit_block'
  );

  return {
    robotsExists: parsed.exists,
    sitemaps: parsed.sitemaps,
    matrix,
    summary: {
      totalSearchBots: searchBots.length,
      allowedSearchCount: allowedSearchBots.length,
      explicitSearchCount: explicitSearchBots.length,
      blockedCriticalSearch: blockedCriticalSearchBots.map((b) => b.agent),
      trainingPolicyDefinedCount: explicitTrainingPolicies.length,
      totalTrainingBots: trainingBots.length
    }
  };
}

module.exports = {
  AI_BOTS,
  parseRobotsTxt,
  evaluateAgentAccess,
  evaluateAiCrawlerMatrix
};
