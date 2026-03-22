/* ══════════════════════════════════════════════
   AI Study Buddy — Application Logic
   ══════════════════════════════════════════════ */

;(function () {
  'use strict';

  // Configure PDF.js worker
  if (typeof pdfjsLib !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }

  /* ─── Storage Helper ────────────────────────────── */
  const Store = {
    _key: 'studybuddy_',
    get(k) { try { return JSON.parse(localStorage.getItem(this._key + k)); } catch { return null; } },
    set(k, v) { localStorage.setItem(this._key + k, JSON.stringify(v)); },
    remove(k) { localStorage.removeItem(this._key + k); },
    clearAll() { Object.keys(localStorage).filter(k => k.startsWith(this._key)).forEach(k => localStorage.removeItem(k)); },
  };

  /* ─── SM‑2 Spaced Repetition ────────────────────── */
  const SM2 = {
    defaults() {
      return { easeFactor: 2.5, interval: 1, repetitions: 0, nextReview: Date.now(), lastReview: null };
    },
    update(card, quality) {
      const q = quality;
      let { easeFactor, interval, repetitions } = card;
      if (q < 2) { repetitions = 0; interval = 1; }
      else {
        if (repetitions === 0) interval = 1;
        else if (repetitions === 1) interval = 3;
        else interval = Math.round(interval * easeFactor);
        repetitions++;
      }
      easeFactor = easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
      if (easeFactor < 1.3) easeFactor = 1.3;
      const now = Date.now();
      return { easeFactor, interval, repetitions, nextReview: now + interval * 86400000, lastReview: now };
    },
    isDue(card) { return Date.now() >= card.nextReview; },
  };

  /* ─── Note Parser ───────────────────────────────── */
  const NoteParser = {
    parse(text) {
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      const pairs = [];

      for (const line of lines) {
        const colonMatch = line.match(/^(.+?)\s*[:–—-]\s+(.+)$/);
        if (colonMatch && colonMatch[1].length > 1 && colonMatch[2].length > 3) {
          pairs.push({ front: colonMatch[1].trim(), back: colonMatch[2].trim() });
          continue;
        }
        const bulletMatch = line.match(/^[\-\*•]\s+(.+?)\s*[:–—-]\s+(.+)$/);
        if (bulletMatch && bulletMatch[1].length > 1 && bulletMatch[2].length > 3) {
          pairs.push({ front: bulletMatch[1].trim(), back: bulletMatch[2].trim() });
          continue;
        }
      }

      if (pairs.length < 3 && lines.length >= 4) {
        const sentences = text.replace(/\n/g, ' ').split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 10);
        for (const s of sentences) {
          const words = s.split(' ');
          if (words.length >= 5) {
            const stopwords = new Set(['the','a','an','is','are','was','were','be','been','being','have','has','had',
              'do','does','did','will','would','shall','should','may','might','can','could',
              'and','but','or','nor','for','yet','so','in','on','at','to','of','by','with',
              'from','up','about','into','through','during','before','after','above','below',
              'between','out','off','over','under','again','further','then','once','that','this',
              'these','those','it','its','they','them','their','he','she','we','our','his','her',
              'not','no','all','each','every','both','few','more','most','other','some','such',
              'than','too','very','just','also','there','here','when','where','why','how','what',
              'which','who','whom','if']);
            const candidates = words.filter(w => {
              const clean = w.replace(/[^a-zA-Z]/g, '').toLowerCase();
              return clean.length > 3 && !stopwords.has(clean);
            });
            if (candidates.length > 0) {
              const keyword = candidates.reduce((a, b) => a.length >= b.length ? a : b);
              const blank = s.replace(keyword, '_____');
              pairs.push({ front: blank, back: keyword.replace(/[^a-zA-Z0-9 ]/g, '') });
            }
          }
        }
      }

      const numberedItems = lines.filter(l => /^\d+[\.\)]\s+/.test(l)).map(l => l.replace(/^\d+[\.\)]\s+/, ''));
      if (numberedItems.length >= 3) {
        for (const item of numberedItems) {
          if (pairs.some(p => p.front === item || p.back === item)) continue;
          const words = item.split(' ');
          if (words.length >= 4) {
            const stopwords = new Set(['the','a','an','is','are','was','were','and','but','or','to','of','in','on','at','by','with','for','that','this','it']);
            const candidates = words.filter(w => { const c = w.replace(/[^a-zA-Z]/g,'').toLowerCase(); return c.length > 3 && !stopwords.has(c); });
            if (candidates.length > 0) {
              const keyword = candidates.reduce((a,b) => a.length >= b.length ? a : b);
              pairs.push({ front: item.replace(keyword, '_____'), back: keyword.replace(/[^a-zA-Z0-9 ]/g,'') });
            }
          }
        }
      }

      return pairs;
    },

    generateMCQs(pairs) {
      if (pairs.length < 2) return [];
      const mcqs = [];
      const allBacks = pairs.map(p => p.back);
      for (const pair of pairs) {
        const correctAnswer = pair.back;
        const distractors = allBacks.filter(b => b !== correctAnswer).sort(() => Math.random() - 0.5).slice(0, 3);
        if (distractors.length < 1) continue;
        while (distractors.length < 3 && distractors.length < allBacks.length - 1) {
          const rand = allBacks[Math.floor(Math.random() * allBacks.length)];
          if (rand !== correctAnswer && !distractors.includes(rand)) distractors.push(rand);
        }
        const options = [correctAnswer, ...distractors].sort(() => Math.random() - 0.5);
        mcqs.push({ question: `What is: ${pair.front}?`, options, correctIndex: options.indexOf(correctAnswer) });
      }
      return mcqs;
    },

    /**
     * Generate short-answer Q&A pairs from the parsed term/definition pairs.
     * Each item: { question, answer }
     */
    generateShortAnswers(pairs) {
      if (pairs.length < 1) return [];
      const templates = [
        (f, b) => ({ question: `Define "${f}".`, answer: b }),
        (f, b) => ({ question: `What does "${f}" mean?`, answer: b }),
        (f, b) => ({ question: `In one or two sentences, explain: ${f}`, answer: b }),
        (f, b) => ({ question: `Briefly describe: ${f}`, answer: b }),
      ];
      return pairs.map((p, i) => {
        const tpl = templates[i % templates.length];
        return tpl(p.front, p.back);
      });
    },

    /**
     * Generate essay questions from grouped concepts.
     * Each item: { question, keyPoints: string[] }
     */
    generateEssayQuestions(pairs, topicTitle) {
      if (pairs.length < 1) return [];
      const essays = [];
      const topic = topicTitle || 'this topic';

      // Essay 1: Broad overview (always generated)
      essays.push({
        question: `Write a comprehensive essay discussing the key concepts of "${topic}". Make sure to cover the most important terms and their significance.`,
        keyPoints: pairs.slice(0, Math.min(5, pairs.length)).map(p => `${p.front}: ${p.back}`),
      });

      // Essay 2: Compare/contrast if enough pairs
      if (pairs.length >= 2) {
        const a = pairs[0], b = pairs[1];
        essays.push({
          question: `Compare and contrast "${a.front}" and "${b.front}". Discuss their definitions, similarities, and differences with examples.`,
          keyPoints: [
            `${a.front}: ${a.back}`,
            `${b.front}: ${b.back}`,
            'Identify at least two similarities',
            'Identify at least two differences',
            'Provide a real-world example for each',
          ],
        });
      }

      // Essay 3: Application
      if (pairs.length >= 2) {
        const concept = pairs[Math.floor(pairs.length / 2)];
        essays.push({
          question: `Explain how "${concept.front}" applies in real-world contexts. Why is it important? Support your answer with examples from the topic "${topic}".`,
          keyPoints: [
            `Core definition: ${concept.back}`,
            'At least one real-world application',
            'Explanation of its importance',
            'Connection to other concepts in the topic',
          ],
        });
      }

      // Essay 4: Critical thinking
      if (pairs.length >= 3) {
        essays.push({
          question: `Critically analyse the following concepts from "${topic}" and explain how they relate to each other: ${pairs.slice(0, 3).map(p => p.front).join(', ')}.`,
          keyPoints: pairs.slice(0, 3).map(p => `${p.front}: ${p.back}`).concat([
            'Explain the relationship between the concepts',
            'Discuss any limitations or exceptions',
          ]),
        });
      }

      // Essay 5: Synthesis
      if (pairs.length >= 4) {
        essays.push({
          question: `Using the concepts covered in "${topic}", synthesise a coherent argument about why this subject area is important to understand. Draw on at least four key terms in your response.`,
          keyPoints: pairs.slice(0, 4).map(p => `${p.front}: ${p.back}`).concat([
            'Clear thesis statement',
            'Logical progression of ideas',
            'Conclusion that references the big picture',
          ]),
        });
      }

      return essays;
    },
  };

  /* ─── PDF Text Extractor ────────────────────────── */
  async function extractTextFromPDF(file) {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    let fullText = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map(item => item.str).join(' ');
      fullText += pageText + '\n';
    }
    return fullText.trim();
  }

  /* ─── App State ─────────────────────────────────── */
  let topics      = Store.get('topics') || [];
  let streak      = Store.get('streak') || { count: 0, lastDate: null };
  let currentView = 'notes';
  let activeTopic = null;

  /* Migrate older stored topics that lack shortAnswers / essayQuestions */
  function migrateLegacyTopics() {
    let changed = false;
    topics.forEach(t => {
      if (!t.shortAnswers) {
        const pairs = NoteParser.parse(t.noteText || '');
        t.shortAnswers   = NoteParser.generateShortAnswers(pairs);
        t.essayQuestions = NoteParser.generateEssayQuestions(pairs, t.title);
        changed = true;
      }
    });
    if (changed) save();
  }

  // Flashcard session
  let fcIndex = 0;
  let fcCards = [];

  // MCQ session
  let quizIndex     = 0;
  let quizQuestions = [];
  let quizAnswers   = [];

  // Short-answer session
  let saIndex     = 0;
  let saQuestions = [];
  let saScores    = [];

  // Essay session
  let essayIndex     = 0;
  let essayQuestions = [];

  /* ─── Init ──────────────────────────────────────── */
  function init() {
    migrateLegacyTopics(); // backfill old localStorage data
    setupRouter();
    setupNotes();
    setupPDFUpload();
    setupFlashcards();
    setupQuiz();
    setupShortAnswer();
    setupEssay();
    setupDashboard();
    setupMobile();
    updateBadges();
    const hash = location.hash.replace('#', '') || 'notes';
    navigateTo(hash);
  }

  /* ─── Router ────────────────────────────────────── */
  function setupRouter() {
    document.querySelectorAll('.nav-link').forEach(link => {
      link.addEventListener('click', e => {
        e.preventDefault();
        navigateTo(link.dataset.view);
        document.getElementById('sidebar').classList.remove('open');
      });
    });
    window.addEventListener('hashchange', () => {
      navigateTo(location.hash.replace('#', '') || 'notes');
    });
  }

  function navigateTo(view) {
    currentView = view;
    location.hash = view;
    document.querySelectorAll('.nav-link').forEach(l => l.classList.toggle('active', l.dataset.view === view));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const el = document.getElementById('view-' + view);
    if (el) el.classList.add('active');
    if (view === 'flashcards') refreshFlashcardView();
    if (view === 'quiz') refreshQuizView();
    if (view === 'shortanswer') refreshShortAnswerView();
    if (view === 'essay') refreshEssayView();
    if (view === 'dashboard') refreshDashboard();
  }

  /* ─── PDF Upload ────────────────────────────────── */
  function setupPDFUpload() {
    const zone      = document.getElementById('pdf-upload-zone');
    const fileInput = document.getElementById('pdf-file-input');
    const clearBtn  = document.getElementById('pdf-clear-btn');

    // Click on zone opens file picker (but not if already showing success)
    zone.addEventListener('click', e => {
      if (e.target.closest('#pdf-success') || e.target.closest('label[for="pdf-file-input"]')) return;
      if (document.getElementById('pdf-success').style.display === 'none' ||
          document.getElementById('pdf-success').style.display === '') {
        fileInput.click();
      }
    });

    fileInput.addEventListener('change', () => {
      if (fileInput.files[0]) handlePDFFile(fileInput.files[0]);
    });

    // Drag & Drop
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (file && file.type === 'application/pdf') handlePDFFile(file);
      else toast('Please drop a PDF file.', 'error');
    });

    clearBtn.addEventListener('click', e => {
      e.stopPropagation();
      resetPDFUpload();
    });
  }

  async function handlePDFFile(file) {
    if (typeof pdfjsLib === 'undefined') {
      toast('PDF.js library not loaded. Please check your internet connection.', 'error');
      return;
    }
    const zone    = document.getElementById('pdf-upload-zone');
    const loading = document.getElementById('pdf-loading');
    const success = document.getElementById('pdf-success');
    const fname   = document.getElementById('pdf-filename');

    zone.classList.add('loading');
    loading.style.display = 'flex';
    success.style.display  = 'none';

    // Auto-fill title from filename
    const titleEl = document.getElementById('note-title');
    if (!titleEl.value.trim()) {
      titleEl.value = file.name.replace(/\.pdf$/i, '').replace(/[-_]/g, ' ');
    }

    try {
      const text = await extractTextFromPDF(file);
      if (!text || text.length < 20) {
        toast('Could not extract text from this PDF. It may be scanned/image-based.', 'error');
        resetPDFUpload();
        return;
      }
      // Put extracted text into textarea
      const textarea = document.getElementById('note-content');
      textarea.value = text;
      textarea.dispatchEvent(new Event('input'));

      fname.textContent = file.name;
      loading.style.display = 'none';
      success.style.display  = 'flex';
      zone.classList.remove('loading');
      toast(`PDF extracted: ${Math.round(text.length / 1000)}k characters ready!`, 'success');
    } catch (err) {
      console.error(err);
      toast('Failed to read PDF. ' + err.message, 'error');
      resetPDFUpload();
    }
  }

  function resetPDFUpload() {
    document.getElementById('pdf-loading').style.display = 'none';
    document.getElementById('pdf-success').style.display  = 'none';
    document.getElementById('pdf-upload-zone').classList.remove('loading');
    document.getElementById('pdf-file-input').value = '';
  }

  /* ─── Notes Setup ───────────────────────────────── */
  function setupNotes() {
    const textarea  = document.getElementById('note-content');
    const charCount = document.getElementById('char-count');
    const genBtn    = document.getElementById('generate-btn');
    const clearBtn  = document.getElementById('clear-all-btn');

    textarea.addEventListener('input', () => {
      charCount.textContent = textarea.value.length + ' characters';
      genBtn.disabled = textarea.value.trim().length < 20;
      genBtn.classList.toggle('btn-glow', textarea.value.trim().length >= 20);
    });

    genBtn.addEventListener('click', () => generateStudyMaterials());

    clearBtn.addEventListener('click', () => {
      if (confirm('This will delete all your notes, flashcards, quiz history, and progress. Are you sure?')) {
        Store.clearAll();
        topics = [];
        streak = { count: 0, lastDate: null };
        toast('All data cleared', 'info');
        renderSavedNotes();
        updateBadges();
        refreshDashboard();
        refreshFlashcardView();
        refreshQuizView();
        refreshShortAnswerView();
        refreshEssayView();
      }
    });

    renderSavedNotes();
  }

  function generateStudyMaterials() {
    const textarea = document.getElementById('note-content');
    const titleEl  = document.getElementById('note-title');
    const text     = textarea.value.trim();
    const title    = titleEl.value.trim() || 'Untitled Topic';

    if (text.length < 20) return;

    const doFlashcards  = document.getElementById('opt-flashcards').checked;
    const doMCQ         = document.getElementById('opt-mcq').checked;
    const doShortAnswer = document.getElementById('opt-shortanswer').checked;
    const doEssay       = document.getElementById('opt-essay').checked;

    const pairs = NoteParser.parse(text);
    if (pairs.length < 1) {
      toast('Could not extract study material. Try using "Term: Definition" format.', 'error');
      return;
    }

    const flashcards   = doFlashcards  ? pairs.map(p => ({ id: uid(), front: p.front, back: p.back, ...SM2.defaults() })) : [];
    const mcqs         = doMCQ         ? NoteParser.generateMCQs(pairs)              : [];
    const shortAnswers = doShortAnswer ? NoteParser.generateShortAnswers(pairs)       : [];
    const essayQs      = doEssay       ? NoteParser.generateEssayQuestions(pairs, title) : [];

    const topic = {
      id: uid(),
      title,
      createdAt: Date.now(),
      noteText: text,
      flashcards,
      mcqs,
      shortAnswers,
      essayQuestions: essayQs,
    };

    topics.push(topic);
    save();

    textarea.value = '';
    titleEl.value  = '';
    document.getElementById('char-count').textContent = '0 characters';
    document.getElementById('generate-btn').disabled = true;
    document.getElementById('generate-btn').classList.remove('btn-glow');
    resetPDFUpload();

    renderSavedNotes();
    updateBadges();

    const summary = [
      doFlashcards  && `${flashcards.length} flashcards`,
      doMCQ         && `${mcqs.length} MCQs`,
      doShortAnswer && `${shortAnswers.length} short-answer Qs`,
      doEssay       && `${essayQs.length} essay Qs`,
    ].filter(Boolean).join(', ');
    toast(`Generated: ${summary}!`, 'success');
  }

  function renderSavedNotes() {
    const section = document.getElementById('saved-notes');
    const list    = document.getElementById('notes-list');
    if (topics.length === 0) { section.style.display = 'none'; return; }
    section.style.display = 'block';

    list.innerHTML = topics.map(t => `
      <div class="note-card" data-id="${t.id}">
        <button class="note-delete" data-id="${t.id}" title="Delete topic">&times;</button>
        <h4>${esc(t.title)}</h4>
        <div class="note-meta">
          <span>🃏 ${t.flashcards.length} cards</span>
          <span>❓ ${t.mcqs.length} MCQs</span>
          <span>✏️ ${(t.shortAnswers||[]).length} SA</span>
          <span>📝 ${(t.essayQuestions||[]).length} essays</span>
          <span>${relativeDate(t.createdAt)}</span>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('.note-delete').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        topics = topics.filter(t => t.id !== btn.dataset.id);
        save();
        renderSavedNotes();
        updateBadges();
        toast('Topic deleted', 'info');
      });
    });

    list.querySelectorAll('.note-card').forEach(card => {
      card.addEventListener('click', () => {
        const t = topics.find(x => x.id === card.dataset.id);
        if (t) {
          document.getElementById('note-title').value = t.title;
          document.getElementById('note-content').value = t.noteText;
          document.getElementById('char-count').textContent = t.noteText.length + ' characters';
          document.getElementById('generate-btn').disabled = t.noteText.trim().length < 20;
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    });
  }

  /* ─── Flashcards ────────────────────────────────── */
  function setupFlashcards() {
    document.getElementById('flashcard').addEventListener('click', () => {
      document.getElementById('flashcard').classList.toggle('flipped');
      if (document.getElementById('flashcard').classList.contains('flipped')) {
        document.getElementById('fc-rating').style.display = 'block';
      }
    });
    document.querySelectorAll('.btn-rating').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.quality) rateFlashcard(parseInt(btn.dataset.quality));
      });
    });
    document.getElementById('fc-prev').addEventListener('click', () => { if (fcIndex > 0) { fcIndex--; showFlashcard(); } });
    document.getElementById('fc-skip').addEventListener('click', () => {
      if (fcIndex < fcCards.length - 1) { fcIndex++; showFlashcard(); }
      else showFCComplete();
    });
    document.getElementById('fc-restart').addEventListener('click', () => startFlashcardSession());
  }

  function refreshFlashcardView() {
    const sel = document.getElementById('fc-topic-selector');
    renderTopicSelector(sel, 'fc');
    const hasDeck = topics.some(t => t.flashcards.length > 0);
    document.getElementById('fc-empty').style.display    = hasDeck ? 'none' : 'flex';
    document.getElementById('fc-deck').style.display     = 'none';
    document.getElementById('fc-complete').style.display = 'none';
    if (!hasDeck) return;
    if (!activeTopic) activeTopic = topics.find(t => t.flashcards.length > 0)?.id;
    startFlashcardSession();
  }

  function startFlashcardSession() {
    const topic = topics.find(t => t.id === activeTopic);
    if (!topic || topic.flashcards.length === 0) {
      document.getElementById('fc-empty').style.display = 'flex';
      document.getElementById('fc-deck').style.display  = 'none';
      return;
    }
    fcCards = [...topic.flashcards].sort(() => Math.random() - 0.5);
    fcIndex = 0;
    document.getElementById('fc-empty').style.display    = 'none';
    document.getElementById('fc-deck').style.display     = 'block';
    document.getElementById('fc-complete').style.display = 'none';
    showFlashcard();
  }

  function showFlashcard() {
    const card = fcCards[fcIndex];
    document.getElementById('fc-front-text').textContent = card.front;
    document.getElementById('fc-back-text').textContent  = card.back;
    document.getElementById('flashcard').classList.remove('flipped');
    document.getElementById('fc-rating').style.display = 'none';
    document.getElementById('fc-progress-text').textContent = `Card ${fcIndex + 1} of ${fcCards.length}`;
    document.getElementById('fc-progress-fill').style.width = ((fcIndex + 1) / fcCards.length * 100) + '%';
    document.getElementById('fc-prev').disabled = fcIndex === 0;
    document.getElementById('fc-skip').textContent = fcIndex === fcCards.length - 1 ? 'Finish' : 'Skip →';
  }

  function rateFlashcard(quality) {
    const card = fcCards[fcIndex];
    const srUpdate = SM2.update(card, quality);
    Object.assign(card, srUpdate);
    const topic = topics.find(t => t.id === activeTopic);
    if (topic) {
      const orig = topic.flashcards.find(f => f.id === card.id);
      if (orig) Object.assign(orig, srUpdate);
    }
    save();
    updateStreak();
    if (fcIndex < fcCards.length - 1) { fcIndex++; showFlashcard(); }
    else showFCComplete();
  }

  function showFCComplete() {
    document.getElementById('fc-deck').style.display     = 'none';
    document.getElementById('fc-complete').style.display = 'block';
    document.getElementById('fc-complete-summary').textContent =
      `You reviewed ${fcCards.length} cards. Keep going to strengthen your memory!`;
  }

  /* ─── MCQ Quiz ──────────────────────────────────── */
  function setupQuiz() {
    document.getElementById('quiz-next').addEventListener('click', nextQuizQuestion);
    document.getElementById('quiz-retry').addEventListener('click', startQuiz);
    document.getElementById('quiz-review').addEventListener('click', toggleQuizReview);
  }

  function refreshQuizView() {
    const sel = document.getElementById('quiz-topic-selector');
    renderTopicSelector(sel, 'quiz');
    const hasQ = topics.some(t => t.mcqs.length > 0);
    document.getElementById('quiz-empty').style.display   = hasQ ? 'none' : 'flex';
    document.getElementById('quiz-active').style.display  = 'none';
    document.getElementById('quiz-results').style.display = 'none';
    if (!hasQ) return;
    if (!activeTopic) activeTopic = topics.find(t => t.mcqs.length > 0)?.id;
    startQuiz();
  }

  function startQuiz() {
    const topic = topics.find(t => t.id === activeTopic);
    if (!topic || topic.mcqs.length === 0) {
      document.getElementById('quiz-empty').style.display   = 'flex';
      document.getElementById('quiz-active').style.display  = 'none';
      document.getElementById('quiz-results').style.display = 'none';
      return;
    }
    quizQuestions = [...topic.mcqs].sort(() => Math.random() - 0.5);
    quizIndex = 0; quizAnswers = [];
    document.getElementById('quiz-empty').style.display        = 'none';
    document.getElementById('quiz-active').style.display       = 'block';
    document.getElementById('quiz-results').style.display      = 'none';
    document.getElementById('quiz-review-list').style.display  = 'none';
    showQuizQuestion();
  }

  function showQuizQuestion() {
    const q = quizQuestions[quizIndex];
    document.getElementById('quiz-question').textContent = q.question;
    document.getElementById('quiz-progress-text').textContent = `Question ${quizIndex + 1} of ${quizQuestions.length}`;
    document.getElementById('quiz-progress-fill').style.width = ((quizIndex + 1) / quizQuestions.length * 100) + '%';
    document.getElementById('quiz-next').style.display = 'none';
    const optionsEl = document.getElementById('quiz-options');
    const letters   = ['A', 'B', 'C', 'D'];
    optionsEl.innerHTML = q.options.map((opt, i) => `
      <button class="quiz-option" data-index="${i}">
        <span class="option-letter">${letters[i] || '?'}</span>
        <span>${esc(opt)}</span>
      </button>
    `).join('');
    optionsEl.querySelectorAll('.quiz-option').forEach(btn => {
      btn.addEventListener('click', () => selectQuizAnswer(parseInt(btn.dataset.index)));
    });
  }

  function selectQuizAnswer(selectedIndex) {
    const q = quizQuestions[quizIndex];
    const correct = selectedIndex === q.correctIndex;
    quizAnswers.push({ questionIndex: quizIndex, selectedIndex, correct });
    document.querySelectorAll('.quiz-option').forEach((opt, i) => {
      opt.style.pointerEvents = 'none';
      if (i === q.correctIndex) opt.classList.add('correct');
      if (i === selectedIndex && !correct) opt.classList.add('wrong');
    });
    document.getElementById('quiz-next').style.display  = 'inline-flex';
    document.getElementById('quiz-next').textContent = quizIndex === quizQuestions.length - 1 ? 'See Results' : 'Next Question →';
  }

  function nextQuizQuestion() {
    if (quizIndex < quizQuestions.length - 1) { quizIndex++; showQuizQuestion(); }
    else showQuizResults();
  }

  function showQuizResults() {
    document.getElementById('quiz-active').style.display  = 'none';
    document.getElementById('quiz-results').style.display = 'block';
    const correct = quizAnswers.filter(a => a.correct).length;
    const total   = quizAnswers.length;
    const pct     = Math.round((correct / total) * 100);
    document.getElementById('score-percent').textContent = pct + '%';
    const circ = 2 * Math.PI * 52;
    const ring  = document.getElementById('score-ring-fill');
    ring.style.strokeDasharray = circ;
    setTimeout(() => { ring.style.strokeDashoffset = circ - (pct / 100) * circ; }, 100);
    const icon  = document.getElementById('quiz-result-icon');
    const title = document.getElementById('quiz-result-title');
    if (pct >= 90)      { icon.textContent = '🏆'; title.textContent = 'Outstanding!'; }
    else if (pct >= 70) { icon.textContent = '🌟'; title.textContent = 'Great Job!'; }
    else if (pct >= 50) { icon.textContent = '👍'; title.textContent = 'Good Effort!'; }
    else                { icon.textContent = '💪'; title.textContent = 'Keep Practicing!'; }
    document.getElementById('quiz-result-summary').textContent = `You got ${correct} out of ${total} questions correct.`;
    updateStreak();
  }

  function toggleQuizReview() {
    const list = document.getElementById('quiz-review-list');
    if (list.style.display === 'none') {
      list.style.display = 'block';
      list.innerHTML = quizAnswers.map(a => {
        const q = quizQuestions[a.questionIndex];
        return `
          <div class="review-item ${a.correct ? 'review-correct' : 'review-wrong'}">
            <div class="review-q">${a.correct ? '✅' : '❌'} ${esc(q.question)}</div>
            <div class="review-a">Correct: <strong>${esc(q.options[q.correctIndex])}</strong>${!a.correct ? ` — You chose: ${esc(q.options[a.selectedIndex])}` : ''}</div>
          </div>`;
      }).join('');
    } else { list.style.display = 'none'; }
  }

  /* ─── Short Answer ──────────────────────────────── */
  function setupShortAnswer() {
    document.getElementById('sa-reveal-btn').addEventListener('click', revealShortAnswer);
    document.getElementById('sa-skip-btn').addEventListener('click', () => {
      if (saIndex < saQuestions.length - 1) { saIndex++; showShortAnswer(); }
      else completeSA();
    });
    document.getElementById('sa-restart').addEventListener('click', startShortAnswerSession);

    // Self-rating buttons
    document.querySelectorAll('[data-sa-quality]').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = parseInt(btn.dataset.saQuality);
        saScores.push(q);
        if (saIndex < saQuestions.length - 1) { saIndex++; showShortAnswer(); }
        else completeSA();
      });
    });
  }

  function refreshShortAnswerView() {
    const sel = document.getElementById('sa-topic-selector');
    renderTopicSelector(sel, 'sa');
    const hasSA = topics.some(t => (t.shortAnswers||[]).length > 0);
    document.getElementById('sa-empty').style.display    = hasSA ? 'none' : 'flex';
    document.getElementById('sa-active').style.display   = 'none';
    document.getElementById('sa-complete').style.display = 'none';
    if (!hasSA) return;
    if (!activeTopic) activeTopic = topics.find(t => (t.shortAnswers||[]).length > 0)?.id;
    startShortAnswerSession();
  }

  function startShortAnswerSession() {
    const topic = topics.find(t => t.id === activeTopic);
    if (!topic || !(topic.shortAnswers||[]).length) {
      document.getElementById('sa-empty').style.display  = 'flex';
      document.getElementById('sa-active').style.display = 'none';
      return;
    }
    saQuestions = [...topic.shortAnswers].sort(() => Math.random() - 0.5);
    saIndex = 0; saScores = [];
    document.getElementById('sa-empty').style.display    = 'none';
    document.getElementById('sa-active').style.display   = 'block';
    document.getElementById('sa-complete').style.display = 'none';
    showShortAnswer();
  }

  function showShortAnswer() {
    const q = saQuestions[saIndex];
    document.getElementById('sa-question-text').textContent = q.question;
    document.getElementById('sa-user-answer').value = '';
    document.getElementById('sa-model-answer').style.display = 'none';
    document.getElementById('sa-reveal-btn').style.display   = 'inline-flex';
    document.getElementById('sa-skip-btn').style.display     = 'inline-flex';
    document.getElementById('sa-progress-text').textContent  = `Question ${saIndex + 1} of ${saQuestions.length}`;
    document.getElementById('sa-progress-fill').style.width  = ((saIndex + 1) / saQuestions.length * 100) + '%';
  }

  function revealShortAnswer() {
    const q = saQuestions[saIndex];
    document.getElementById('sa-model-text').textContent     = q.answer;
    document.getElementById('sa-model-answer').style.display = 'block';
    document.getElementById('sa-reveal-btn').style.display   = 'none';
    document.getElementById('sa-skip-btn').style.display     = 'none';
  }

  function completeSA() {
    document.getElementById('sa-active').style.display   = 'none';
    document.getElementById('sa-complete').style.display = 'block';
    const total   = saScores.length;
    const correct = saScores.filter(s => s >= 3).length;
    const partial = saScores.filter(s => s === 2).length;
    document.getElementById('sa-complete-summary').textContent =
      total
        ? `You rated ${correct} answers correct, ${partial} partial out of ${saQuestions.length} questions.`
        : `You practised ${saQuestions.length} short-answer questions!`;
    updateStreak();
  }

  /* ─── Essay Questions ───────────────────────────── */
  function setupEssay() {
    document.getElementById('essay-reveal-btn').addEventListener('click', revealEssayKeyPoints);
    document.getElementById('essay-prev-btn').addEventListener('click', () => {
      if (essayIndex > 0) { essayIndex--; showEssayQuestion(); }
    });
    document.getElementById('essay-next-btn').addEventListener('click', () => {
      if (essayIndex < essayQuestions.length - 1) { essayIndex++; showEssayQuestion(); }
    });
    document.getElementById('essay-user-answer').addEventListener('input', () => {
      const words = document.getElementById('essay-user-answer').value.trim().split(/\s+/).filter(Boolean).length;
      document.getElementById('essay-word-count').textContent = `${words} word${words !== 1 ? 's' : ''}`;
    });
  }

  function refreshEssayView() {
    const sel = document.getElementById('essay-topic-selector');
    renderTopicSelector(sel, 'essay');
    const hasEssay = topics.some(t => (t.essayQuestions||[]).length > 0);
    document.getElementById('essay-empty').style.display       = hasEssay ? 'none' : 'flex';
    document.getElementById('essay-active').style.display      = 'none';
    document.getElementById('essay-empty-topic').style.display = 'none';
    if (!hasEssay) return;
    if (!activeTopic) activeTopic = topics.find(t => (t.essayQuestions||[]).length > 0)?.id;
    startEssaySession();
  }

  function startEssaySession() {
    const topic = topics.find(t => t.id === activeTopic);
    if (!topic || !(topic.essayQuestions||[]).length) {
      document.getElementById('essay-empty-topic').style.display = 'flex';
      document.getElementById('essay-active').style.display      = 'none';
      return;
    }
    essayQuestions = topic.essayQuestions;
    essayIndex     = 0;
    document.getElementById('essay-empty').style.display       = 'none';
    document.getElementById('essay-active').style.display      = 'block';
    document.getElementById('essay-empty-topic').style.display = 'none';
    showEssayQuestion();
  }

  function showEssayQuestion() {
    const q = essayQuestions[essayIndex];
    document.getElementById('essay-question-text').textContent    = q.question;
    document.getElementById('essay-user-answer').value            = '';
    document.getElementById('essay-word-count').textContent       = '0 words';
    document.getElementById('essay-key-points').style.display     = 'none';
    document.getElementById('essay-reveal-btn').style.display     = 'inline-flex';
    document.getElementById('essay-nav-label').textContent        = `Question ${essayIndex + 1} of ${essayQuestions.length}`;
    document.getElementById('essay-prev-btn').disabled            = essayIndex === 0;
    document.getElementById('essay-next-btn').disabled            = essayIndex === essayQuestions.length - 1;
  }

  function revealEssayKeyPoints() {
    const q    = essayQuestions[essayIndex];
    const list = document.getElementById('essay-key-points-list');
    list.innerHTML = q.keyPoints.map(kp => `<li>${esc(kp)}</li>`).join('');
    document.getElementById('essay-key-points').style.display = 'block';
    document.getElementById('essay-reveal-btn').style.display = 'none';
    updateStreak();
  }

  /* ─── Topic Selector ────────────────────────────── */
  function renderTopicSelector(container, prefix) {
    if (topics.length === 0) { container.innerHTML = ''; return; }
    if (!activeTopic) activeTopic = topics[0].id;
    container.innerHTML = topics.map(t => `
      <button class="topic-chip ${t.id === activeTopic ? 'active' : ''}" data-id="${t.id}">${esc(t.title)}</button>
    `).join('');
    container.querySelectorAll('.topic-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        activeTopic = chip.dataset.id;
        container.querySelectorAll('.topic-chip').forEach(c => c.classList.toggle('active', c.dataset.id === activeTopic));
        if (prefix === 'fc')     startFlashcardSession();
        if (prefix === 'quiz')   startQuiz();
        if (prefix === 'sa')     startShortAnswerSession();
        if (prefix === 'essay')  startEssaySession();
      });
    });
  }

  /* ─── Dashboard ─────────────────────────────────── */
  function setupDashboard() {
    document.getElementById('study-due-btn').addEventListener('click', () => navigateTo('flashcards'));
  }

  function refreshDashboard() {
    const allCards  = topics.flatMap(t => t.flashcards.map(f => ({ ...f, topicTitle: t.title, topicId: t.id })));
    const dueCards  = allCards.filter(c => SM2.isDue(c));
    const mastered  = allCards.filter(c => c.repetitions >= 4);
    const totalMCQ  = topics.reduce((s, t) => s + t.mcqs.length, 0);
    const totalSA   = topics.reduce((s, t) => s + (t.shortAnswers||[]).length, 0);
    const totalEssay = topics.reduce((s, t) => s + (t.essayQuestions||[]).length, 0);

    document.getElementById('stat-total-cards').textContent = allCards.length;
    document.getElementById('stat-total-mcq').textContent   = totalMCQ;
    document.getElementById('stat-total-sa').textContent    = totalSA;
    document.getElementById('stat-total-essay').textContent = totalEssay;
    document.getElementById('stat-due-today').textContent   = dueCards.length;
    document.getElementById('stat-mastered').textContent    = mastered.length;
    document.getElementById('stat-streak').textContent      = streak.count;

    const dueList  = document.getElementById('due-cards-list');
    const studyBtn = document.getElementById('study-due-btn');
    if (dueCards.length === 0) {
      dueList.innerHTML = '<p class="empty-inline">No cards due right now. Great job! 🎉</p>';
      studyBtn.style.display = 'none';
    } else {
      dueList.innerHTML = dueCards.slice(0, 15).map(c => `
        <div class="due-card-item">
          <span>${esc(c.front)}</span>
          <span class="due-topic">${esc(c.topicTitle)}</span>
        </div>`).join('');
      studyBtn.style.display = 'inline-flex';
    }

    const upcomingList = document.getElementById('upcoming-list');
    const future = allCards.filter(c => !SM2.isDue(c)).sort((a, b) => a.nextReview - b.nextReview).slice(0, 10);
    upcomingList.innerHTML = future.length
      ? future.map(c => `<div class="upcoming-item"><span>${esc(c.front)}</span><span class="upcoming-date">${relativeDate(c.nextReview)}</span></div>`).join('')
      : '<p class="empty-inline">No upcoming reviews scheduled yet.</p>';

    const masteryList = document.getElementById('mastery-list');
    masteryList.innerHTML = topics.length
      ? topics.map(t => {
          const total = t.flashcards.length;
          const m     = t.flashcards.filter(f => f.repetitions >= 4).length;
          const pct   = total ? Math.round((m / total) * 100) : 0;
          return `<div class="mastery-item">
            <div class="mastery-header"><span>${esc(t.title)}</span><span>${pct}%</span></div>
            <div class="mastery-bar"><div class="mastery-fill" style="width:${pct}%"></div></div>
          </div>`;
        }).join('')
      : '<p class="empty-inline">No topics studied yet.</p>';
  }

  /* ─── Badges ────────────────────────────────────── */
  function updateBadges() {
    setBadge('flashcard-count', topics.reduce((s, t) => s + t.flashcards.length, 0));
    setBadge('quiz-count',      topics.reduce((s, t) => s + t.mcqs.length, 0));
    setBadge('sa-count',        topics.reduce((s, t) => s + (t.shortAnswers||[]).length, 0));
    setBadge('essay-count',     topics.reduce((s, t) => s + (t.essayQuestions||[]).length, 0));
    setBadge('due-badge',       topics.flatMap(t => t.flashcards).filter(c => SM2.isDue(c)).length);
  }

  function setBadge(id, count) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = count;
    el.style.display = count > 0 ? 'inline-block' : 'none';
  }

  /* ─── Streak ────────────────────────────────────── */
  function updateStreak() {
    const today     = new Date().toDateString();
    if (streak.lastDate === today) return;
    const yesterday = new Date(Date.now() - 86400000).toDateString();
    streak.count    = streak.lastDate === yesterday ? streak.count + 1 : 1;
    streak.lastDate = today;
    Store.set('streak', streak);
  }

  /* ─── Mobile ────────────────────────────────────── */
  function setupMobile() {
    document.getElementById('menu-toggle').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('open');
    });
    document.getElementById('main-content').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('open');
    });
  }

  /* ─── Helpers ───────────────────────────────────── */
  function save() { Store.set('topics', topics); Store.set('streak', streak); }
  function uid()  { return Math.random().toString(36).substring(2, 10) + Date.now().toString(36); }
  function esc(str) { const d = document.createElement('div'); d.textContent = str; return d.innerHTML; }

  function relativeDate(ts) {
    const diff    = ts - Date.now();
    const absDiff = Math.abs(diff);
    const mins    = Math.floor(absDiff / 60000);
    const hours   = Math.floor(absDiff / 3600000);
    const days    = Math.floor(absDiff / 86400000);
    if (diff < 0) {
      if (mins < 1)  return 'just now';
      if (mins < 60) return `${mins}m ago`;
      if (hours < 24) return `${hours}h ago`;
      return `${days}d ago`;
    } else {
      if (mins < 60)  return `in ${mins}m`;
      if (hours < 24) return `in ${hours}h`;
      if (days === 0) return 'today';
      if (days === 1) return 'tomorrow';
      return `in ${days} days`;
    }
  }

  function toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const t         = document.createElement('div');
    t.className     = `toast toast-${type}`;
    t.textContent   = message;
    container.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  /* ─── Boot ──────────────────────────────────────── */
  document.addEventListener('DOMContentLoaded', init);
})();
