// Fast, local, no-network checks that run before (or without) the LLM.
// They are deliberately labelled "signals": cues worth a second look, not verdicts.
// English + Russian word lists. Add a language by adding rules with its patterns.

(function () {
  // JS \b is ASCII-only, so build Unicode-aware word boundaries ourselves.
  const W = (p) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${p})(?![\\p{L}\\p{N}])`, 'giu');

  const TEXT = {
    signal_vague_source: {
      en: ['Who exactly? The source isn’t named, so you can’t check it.', 'Which experts or studies, and where can I read them?'],
      ru: ['Кто именно? Источник не назван, поэтому его нельзя проверить.', 'Какие эксперты или исследования, и где их можно прочитать?']
    },
    signal_absolute: {
      en: ['Sweeping statement about a whole group or about everyone.', 'Is this true of all of them, or only some?'],
      ru: ['Обобщение про всю группу или про всех сразу.', 'Это правда про всех, или только про некоторых?']
    },
    signal_number_no_source: {
      en: ['A number is given, but this sentence doesn’t say where it comes from.', 'Where does this number come from, and compared to what?'],
      ru: ['Приведено число, но в предложении не указано, откуда оно.', 'Откуда это число и с чем его сравнивать?']
    },
    signal_obviousness: {
      en: ['“Obviously”-type wording presents a claim as beyond question instead of arguing for it.', 'Is this actually shown, or just asserted?'],
      ru: ['Слова вроде «очевидно» подают утверждение как бесспорное вместо доказательства.', 'Это доказано или просто заявлено?']
    },
    signal_urgency: {
      en: ['Urgency wording pushes you to decide fast instead of thinking it through.', 'What actually happens if I wait and check first?'],
      ru: ['Слова о срочности подталкивают решать быстро, а не обдумывать.', 'Что на самом деле случится, если я сначала проверю?']
    },
    signal_loaded_word: {
      en: ['Emotionally charged word. Could the same fact be described neutrally?', 'What is the neutral description of what happened?'],
      ru: ['Эмоционально окрашенное слово. Можно ли описать тот же факт нейтрально?', 'Как это описать нейтрально?']
    }
  };

  const SOURCE_CUES_EN = /(according to|source|data (from|show)|survey|poll|study|report|census|statistic|published|found that|estimates?|per cent of respondents|\(|https?:\/\/)/i;
  const SOURCE_CUES_RU = /(по данным|согласно|источник|исследовани|опрос|статистик|отч[её]т|доклад|сообщает|по оценк|росстат|\()/i;

  const RULES = [
    // --- vague sources ---
    { type: 'signal_vague_source', conf: 0.5, re: W('(?:(?:many|some|most|top|leading|independent)\\s+)?(?:experts?|scientists?|researchers?|studies|research|sources|analysts|officials|critics|insiders|observers|economists|doctors)\\s+(?:say|says|said|show|shows|showed|suggest|suggests|believe|believes|agree|claim|claims|warn|warns|have\\s+(?:shown|found|warned))') },
    { type: 'signal_vague_source', conf: 0.5, re: W("(?:it is|it's|it has been)\\s+(?:widely\\s+)?(?:believed|known|said|thought|reported|claimed)|according to (?:some|many|experts|sources|reports)|some (?:say|argue|claim)|people are saying") },
    { type: 'signal_vague_source', conf: 0.5, re: W('(?:эксперты|уч[её]ные|специалисты|аналитики|исследования|источники|многие|некоторые|критики|наблюдатели)\\s+(?:считают|говорят|утверждают|полагают|показывают|показали|отмечают|предупреждают|уверены|сходятся)') },
    { type: 'signal_vague_source', conf: 0.5, re: W('по (?:мнению|данным|словам) (?:экспертов|специалистов|источников|аналитиков|уч[её]ных)|как (?:известно|говорят)|принято считать|есть мнение|говорят, что') },

    // --- sweeping generalisations ---
    { type: 'signal_absolute', conf: 0.45, re: W('(?:all|every|no)\\s+(?:[\\p{L}-]+\\s+)?(?:people|politicians|scientists|experts|journalists|immigrants|migrants|men|women|liberals|conservatives|leftists|activists|officials|teachers|doctors|parents|young people|kids|voters|americans|russians|europeans)') },
    { type: 'signal_absolute', conf: 0.45, re: W('(?:everyone|everybody|nobody|no one)\\s+(?:knows|agrees|believes|wants|thinks|can see|understands)') },
    { type: 'signal_absolute', conf: 0.45, re: W('(?:все|каждый)\\s+(?:[\\p{L}-]+\\s+)?(?:люди|жители|граждане|горожане|политики|уч[её]ные|эксперты|журналисты|мигранты|мужчины|женщины|либералы|патриоты|чиновники|родители|дети|избиратели)|(?:все|никто)\\s+(?:[\\p{L}-]+\\s+)?(?:знают|знает|понимают|понимает|согласны|хотят)|(?:всем|каждому) (?:известно|понятно|ясно)') },

    // --- "obviously" claims ---
    { type: 'signal_obviousness', conf: 0.5, re: W("obviously|undeniably|everyone knows|it goes without saying|needless to say|there is no doubt|no one can deny|it's no secret|make no mistake|the truth is") },
    { type: 'signal_obviousness', conf: 0.5, re: W('очевидно|бесспорно|несомненно|ни для кого не секрет|всем известно|разумеется|конечно же|не секрет, что|нет никаких сомнений') },

    // --- urgency ---
    { type: 'signal_urgency', conf: 0.5, re: W("act now|before it's too late|before it is too late|time is running out|don't wait|last chance|now or never") },
    { type: 'signal_urgency', conf: 0.5, re: W('пока не поздно|время уходит|не медлите|действуйте сейчас|последний шанс') },

    // --- charged words ---
    { type: 'signal_loaded_word', conf: 0.45, re: W('disastrous|catastroph(?:e|ic)|outrageous|shocking|horrific|evil|traitors?|treason|puppets?|scam|hoax|insane|lunatic|invasion|flood of|war on|elites|destroying') },
    { type: 'signal_loaded_word', conf: 0.45, re: W('катастроф\\p{L}*|позор\\p{L}*|шокирующ\\p{L}*|предател\\p{L}*|марионет\\p{L}*|мракобес\\p{L}*|ужасающ\\p{L}*|чудовищн\\p{L}*|вражеск\\p{L}*|разрушают|нашествие') }
  ];

  // Numbers that usually need a source: percentages, "N out of M", "N times more".
  const NUMBER_RE = W('\\d+(?:[.,]\\d+)?\\s?(?:%|percent|per cent|процент\\p{L}*)|\\d+\\s+(?:out of|in|из)\\s+\\d+|\\d+(?:[.,]\\d+)?\\s+(?:times|раз(?:а)?)\\s+(?:more|less|higher|lower|больше|меньше|выше|ниже)');

  const MAX_PER_SEGMENT = 2;
  const MAX_TOTAL = 40;

  function textFor(type, lang) {
    const t = TEXT[type];
    return lang === 'ru' ? t.ru : t.en;
  }

  /**
   * @param {Array<{id:string,text:string}>} segments
   * @param {string} lang 'en' | 'ru' (language for explanations)
   * @returns issue objects (without ids)
   */
  function run(segments, lang) {
    const out = [];
    for (const seg of segments) {
      if (out.length >= MAX_TOTAL) break;
      let count = 0;
      const seen = new Set();
      const add = (type, quote, conf) => {
        if (count >= MAX_PER_SEGMENT || seen.has(type)) return;
        seen.add(type);
        count++;
        const [explanation, question] = textFor(type, lang);
        out.push({
          segmentId: seg.id,
          quote: quote.trim(),
          type,
          category: 'signal',
          severity: 1,
          confidence: conf,
          speaker: 'author',
          explanation,
          readerQuestion: question,
          charitableReading: '',
          source: 'heuristic'
        });
      };

      for (const rule of RULES) {
        rule.re.lastIndex = 0;
        const m = rule.re.exec(seg.text);
        if (m) add(rule.type, m[0], rule.conf);
      }

      NUMBER_RE.lastIndex = 0;
      const num = NUMBER_RE.exec(seg.text);
      if (num && !SOURCE_CUES_EN.test(seg.text) && !SOURCE_CUES_RU.test(seg.text)) {
        add('signal_number_no_source', num[0], 0.45);
      }
    }
    return out;
  }

  /**
   * Social threads only: the same text posted by several different accounts in one thread
   * (copy-paste replies are a common sign of coordinated posting). Needs no API.
   */
  function runThread(segments, lang) {
    const posts = new Map();
    for (const s of segments) {
      if (!s.post) continue;
      const p = posts.get(s.post.index) || { info: s.post, segs: [] };
      p.segs.push(s);
      posts.set(s.post.index, p);
    }
    const groups = new Map();
    for (const p of posts.values()) {
      const text = p.segs.map((s) => s.text).join(' ');
      if (CRUtil.words(text).length < 6) continue;
      const key = CRUtil.normalize(text);
      (groups.get(key) || groups.set(key, []).get(key)).push(p);
    }
    const out = [];
    for (const group of groups.values()) {
      const authors = [...new Set(group.map((p) => p.info.author))];
      if (authors.length < 2) continue;
      const list = authors.join(', ');
      for (const p of group) {
        out.push({
          segmentId: p.segs[0].id,
          quote: p.segs[0].text,
          type: 'signal_duplicate_post',
          category: 'signal',
          severity: 2,
          confidence: 0.6,
          speaker: 'author',
          explanation: lang === 'ru'
            ? `Один и тот же текст опубликовали ${authors.length} аккаунта(ов) в этой ветке (${list}). Скопированные ответы бывают признаком скоординированной активности.`
            : `The same text was posted by ${authors.length} accounts in this thread (${list}). Copy-pasted replies can be a sign of coordinated posting.`,
          readerQuestion: lang === 'ru'
            ? 'Это независимые люди или одна кампания?'
            : 'Are these independent people, or one campaign?',
          charitableReading: '',
          source: 'heuristic'
        });
      }
    }
    return out;
  }

  globalThis.CRHeuristics = { run, runThread };
})();
