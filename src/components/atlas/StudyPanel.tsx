import { useEffect, useMemo, useRef, useState } from 'react';
import { formatNodeLabel, type AtlasIndex, type Id, type SourceRef } from '@/lib/anatomy/index';
import { buildFlashcards, orderDeck } from '@/lib/study/flashcards';
import { generateIdentifyQuestion, generateQuiz, type QuizQuestion } from '@/lib/study/quiz';
import {
  getFlashcardBox,
  recordQuiz,
  updateFlashcardBox,
  type StudyProgress,
} from '@/lib/study/progress';

export type StudyMode = 'explore' | 'identify' | 'quiz' | 'flashcards';

export const STUDY_MODES: readonly { readonly id: StudyMode; readonly label: string }[] = [
  { id: 'explore', label: 'Explore' },
  { id: 'identify', label: 'Identify' },
  { id: 'quiz', label: 'Quiz' },
  { id: 'flashcards', label: 'Flashcards' },
];

const QUIZ_LENGTH = 10;
const REVIEW_NOTICE = 'Generated from source-checked data (checked by AI, not professionally reviewed).';

export interface StudyFocus {
  /** Structure to select and frame in 3D, or null to clear. */
  readonly subjectId: Id | null;
  /** When true, related structures (e.g. the correct answers) are highlighted too. */
  readonly reveal: boolean;
}

export interface StudyPanelProps {
  readonly mode: Exclude<StudyMode, 'explore'>;
  readonly index: AtlasIndex;
  /** Structures the session is about: current region (or whole atlas) within the active systems. */
  readonly scopeIds: readonly Id[];
  readonly scopeLabel: string;
  readonly progress: StudyProgress;
  readonly onProgress: (update: (p: StudyProgress) => StudyProgress) => void;
  readonly onFocus: (focus: StudyFocus) => void;
  readonly onShowInAtlas: (structureId: Id) => void;
}

function newSeed(): number {
  return Math.floor(Math.random() * 1_000_000) + 1;
}

function uniqueSources(index: AtlasIndex, question: QuizQuestion): { id: Id; title: string; url?: string }[] {
  const seen = new Map<Id, { id: Id; title: string; url?: string }>();
  const edgeRefs = question.evidenceEdgeIds.flatMap((edgeId) => index.relationshipsById.get(edgeId)?.sources ?? []);
  for (const ref of [...(question.sources ?? []), ...edgeRefs]) {
    if (seen.has(ref.sourceId)) continue;
    const source = index.sourcesById.get(ref.sourceId);
    if (source) seen.set(source.id, source.url ? { id: source.id, title: source.title, url: source.url } : { id: source.id, title: source.title });
  }
  return [...seen.values()];
}

function SourceList({ index, refs }: { index: AtlasIndex; refs: readonly SourceRef[] }) {
  const sources = [...new Set(refs.map((r) => r.sourceId))]
    .map((id) => index.sourcesById.get(id))
    .filter((s): s is NonNullable<typeof s> => s !== undefined);
  if (sources.length === 0) return null;
  return (
    <ul className="study-sources">
      {sources.map((s) => (
        <li key={s.id}>{s.url ? <a href={s.url} rel="noopener noreferrer">{s.title}</a> : s.title}</li>
      ))}
    </ul>
  );
}

/**
 * Moves focus to the returned ref whenever `key` changes (and on first render if `focusOnMount`).
 * The control that caused the change disappears or becomes disabled, which would otherwise drop
 * keyboard focus.
 */
function useFocusOnChange<T extends HTMLElement>(key: string | number, focusOnMount = false) {
  const ref = useRef<T | null>(null);
  const previous = useRef<string | number | null>(focusOnMount ? null : key);
  useEffect(() => {
    if (previous.current === key) return;
    previous.current = key;
    ref.current?.focus();
  }, [key]);
  return ref;
}

function QuestionCard({
  index,
  question,
  questionNumber,
  focusOnMount = false,
  chosenId,
  onChoose,
}: {
  index: AtlasIndex;
  question: QuizQuestion;
  /** Changes with every new question, even when the same one comes up twice. */
  questionNumber: number;
  /** True when a control that no longer exists (e.g. "New quiz") opened this question. */
  focusOnMount?: boolean;
  chosenId: Id | null;
  onChoose: (id: Id) => void;
}) {
  const promptRef = useFocusOnChange<HTMLParagraphElement>(questionNumber, focusOnMount);
  const answered = chosenId !== null;
  const correct = chosenId === question.answerId;
  const sources = uniqueSources(index, question);
  return (
    <div className="study-question" data-kind={question.kind}>
      <p className="study-prompt" id={`q-${question.key}`} ref={promptRef} tabIndex={-1}>{question.prompt}</p>
      <div className="study-options" role="group" aria-labelledby={`q-${question.key}`}>
        {question.options.map((option) => {
          const isAnswer = option.structureId === question.answerId;
          const isChosen = option.structureId === chosenId;
          let state = '';
          if (answered && isAnswer) state = ' is-correct';
          else if (answered && isChosen) state = ' is-wrong';
          return (
            <button
              key={option.structureId}
              type="button"
              className={`study-option${state}`}
              aria-disabled={answered}
              aria-pressed={isChosen}
              onClick={() => {
                if (!answered) onChoose(option.structureId);
              }}
            >
              {option.label}
              {answered && isAnswer ? <span className="study-option-tag"> — correct answer</span> : null}
              {answered && isChosen && !isAnswer ? <span className="study-option-tag"> — your answer</span> : null}
            </button>
          );
        })}
      </div>
      {/* Always mounted: screen readers only announce changes inside an existing live region. */}
      <div role="status" className={answered ? 'study-verdict-slot' : undefined}>
        {answered ? (
          <p className={correct ? 'study-verdict is-correct' : 'study-verdict is-wrong'}>
            {correct ? 'Correct' : 'Not quite'}
            {correct ? null : <span className="sr-only">. The answer is {formatNodeLabel(question.answerId, index)}.</span>}
          </p>
        ) : null}
      </div>
      {answered ? (
        <div className="study-feedback">
          <p className="study-why">
            <strong>Why: </strong>
            {question.explanation}
          </p>
          {question.correctIds.length > 1 ? (
            <p className="study-also">
              Also correct per the data: {question.correctIds.filter((id) => id !== question.answerId).map((id) => formatNodeLabel(id, index)).join(', ')}
            </p>
          ) : null}
          {sources.length > 0 ? (
            <ul className="study-sources">
              {sources.map((s) => (
                <li key={s.id}>{s.url ? <a href={s.url} rel="noopener noreferrer">{s.title}</a> : s.title}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function QuizView({ index, scopeIds, scopeLabel, onProgress, onFocus, onShowInAtlas }: Omit<StudyPanelProps, 'mode' | 'progress'>) {
  const [seed, setSeed] = useState<number>(() => newSeed());
  const [firstSeed] = useState(seed);
  const questions = useMemo(() => generateQuiz(index, { subjectIds: scopeIds, seed, count: QUIZ_LENGTH }), [index, scopeIds, seed]);
  const [position, setPosition] = useState(0);
  const [answers, setAnswers] = useState<readonly (Id | null)[]>([]);
  const [recorded, setRecorded] = useState(false);

  useEffect(() => {
    setPosition(0);
    setAnswers([]);
    setRecorded(false);
  }, [questions]);

  const finished = questions.length > 0 && position >= questions.length;
  const scoreRef = useFocusOnChange<HTMLParagraphElement>(finished ? 'finished' : 'running');
  const current = finished ? undefined : questions[position];
  const chosen = answers[position] ?? null;
  const score = questions.reduce((n, q, i) => n + (answers[i] === q.answerId ? 1 : 0), 0);

  useEffect(() => {
    if (!current) return;
    const answered = chosen !== null;
    onFocus({ subjectId: current.hideSubject && !answered ? null : current.subjectId, reveal: answered && !current.hideSubject });
  }, [current, chosen, onFocus]);

  useEffect(() => {
    if (!finished || recorded) return;
    setRecorded(true);
    const wrongKeys = questions.filter((q, i) => answers[i] !== q.answerId).map((q) => q.key);
    onProgress((p) =>
      recordQuiz(p, { date: new Date().toISOString(), seed, score, total: questions.length, scope: scopeLabel }, wrongKeys),
    );
  }, [finished, recorded, questions, answers, seed, score, scopeLabel, onProgress]);

  if (questions.length === 0) {
    return <p className="study-empty">No questions can be generated for {scopeLabel} with the active systems. Choose another region or turn on more systems.</p>;
  }

  if (finished) {
    const mistakes = questions.filter((q, i) => answers[i] !== q.answerId);
    return (
      <div className="study-summary">
        <p className="study-score" ref={scoreRef} tabIndex={-1}>
          Score: {score} / {questions.length}
        </p>
        {mistakes.length > 0 ? (
          <>
            <h3 className="details-section-heading">Review mistakes</h3>
            <ul className="study-mistakes">
              {mistakes.map((q) => (
                <li key={q.key}>
                  <span>{q.prompt}</span> <strong>{formatNodeLabel(q.answerId, index)}</strong>{' '}
                  <button type="button" className="details-structure-btn" onClick={() => onShowInAtlas(q.subjectId)}>
                    Show in atlas
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <button type="button" className="tool-btn" onClick={() => setSeed(newSeed())}>
          New quiz
        </button>
      </div>
    );
  }

  return (
    <div>
      <p className="study-progress-line">
        Question {position + 1} of {questions.length} · {scopeLabel}
      </p>
      {current ? (
        <QuestionCard
          index={index}
          question={current}
          questionNumber={position}
          focusOnMount={seed !== firstSeed}
          chosenId={chosen}
          onChoose={(id) => setAnswers((prev) => {
            const next = [...prev];
            next[position] = id;
            return next;
          })}
        />
      ) : null}
      <div className="study-actions">
        <button type="button" className="tool-btn" disabled={chosen === null} onClick={() => setPosition((p) => p + 1)}>
          {position + 1 === questions.length ? 'See score' : 'Next question'}
        </button>
      </div>
    </div>
  );
}

function IdentifyView({ index, scopeIds, scopeLabel, onFocus, onShowInAtlas }: Omit<StudyPanelProps, 'mode' | 'progress' | 'onProgress'>) {
  const [seed, setSeed] = useState<number>(() => newSeed());
  const question = useMemo(() => generateIdentifyQuestion(index, scopeIds, seed), [index, scopeIds, seed]);
  const [chosen, setChosen] = useState<Id | null>(null);
  const [tally, setTally] = useState({ right: 0, total: 0 });

  useEffect(() => setChosen(null), [question]);
  useEffect(() => {
    if (question) onFocus({ subjectId: question.subjectId, reveal: false });
  }, [question, onFocus]);

  if (!question) {
    return <p className="study-empty">Not enough 3D structures in {scopeLabel} with the active systems. Choose another region or turn on more systems.</p>;
  }
  return (
    <div>
      <p className="study-progress-line">
        {tally.right} / {tally.total} correct this session · {scopeLabel}
      </p>
      <QuestionCard
        index={index}
        question={question}
        questionNumber={seed}
        chosenId={chosen}
        onChoose={(id) => {
          setChosen(id);
          setTally((t) => ({ right: t.right + (id === question.answerId ? 1 : 0), total: t.total + 1 }));
        }}
      />
      <div className="study-actions">
        <button type="button" className="tool-btn" disabled={chosen === null} onClick={() => setSeed((s) => s + 1)}>
          Next structure
        </button>
        {chosen !== null ? (
          <button type="button" className="tool-btn" onClick={() => onShowInAtlas(question.subjectId)}>
            Show in atlas
          </button>
        ) : null}
      </div>
    </div>
  );
}

function FlashcardsView({ index, scopeIds, scopeLabel, progress, onProgress, onFocus }: Omit<StudyPanelProps, 'mode' | 'onShowInAtlas'>) {
  const [seed] = useState<number>(() => newSeed());
  const cards = useMemo(() => buildFlashcards(index, scopeIds), [index, scopeIds]);
  // Deck order is fixed for the session; boxes change as the student answers.
  // Note: `progress` is read once per deck on purpose, so answering does not reshuffle mid-session.
  const deck = useMemo(() => orderDeck(cards, (id) => getFlashcardBox(progress, id), seed), [cards, seed]);
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    setPosition(0);
    setFlipped(false);
  }, [deck]);

  const card = deck.length > 0 ? deck[position % deck.length] : undefined;
  const cardRef = useFocusOnChange<HTMLDivElement>(`${position}:${flipped ? 'back' : 'front'}`);
  useEffect(() => {
    if (card) onFocus({ subjectId: card.structureId, reveal: flipped });
  }, [card, flipped, onFocus]);

  if (!card) {
    return <p className="study-empty">No flashcards with sourced facts for {scopeLabel} with the active systems.</p>;
  }
  const answer = (known: boolean) => {
    onProgress((p) => updateFlashcardBox(p, card.structureId, known));
    setFlipped(false);
    setPosition((p) => p + 1);
  };
  return (
    <div>
      <p className="study-progress-line">
        Card {(position % deck.length) + 1} of {deck.length} · box {getFlashcardBox(progress, card.structureId)} · {scopeLabel}
      </p>
      <div className="study-card" ref={cardRef} tabIndex={-1} role="group" aria-label={flipped ? 'Flashcard answer' : 'Flashcard'}>
        <p className="study-card-title">{card.title}</p>
        {card.latinName ? <p className="details-latin-name">{card.latinName}</p> : null}
        {flipped ? (
          <div className="study-card-back">
            {card.summary ? (
              <p>
                {card.summary.text}
              </p>
            ) : null}
            {card.sections.map((section) => (
              <div key={section.heading} className="study-card-section">
                <h3>{section.heading}</h3>
                <ul>
                  {section.items.map((item) => (
                    <li key={item.edgeId}>{item.text}</li>
                  ))}
                </ul>
              </div>
            ))}
            <SourceList index={index} refs={[...(card.summary?.sources ?? []), ...card.sections.flatMap((s) => s.items.flatMap((i) => i.sources))]} />
          </div>
        ) : (
          <p className="study-card-hint">Recall its key relationships, then reveal the answer.</p>
        )}
      </div>
      <div className="study-actions">
        {flipped ? (
          <>
            <button type="button" className="tool-btn" onClick={() => answer(false)}>
              Again
            </button>
            <button type="button" className="tool-btn" onClick={() => answer(true)}>
              Knew it
            </button>
          </>
        ) : (
          <button type="button" className="tool-btn" onClick={() => setFlipped(true)}>
            Reveal answer
          </button>
        )}
      </div>
    </div>
  );
}

export function StudyPanel(props: StudyPanelProps) {
  const { mode } = props;
  return (
    <div className="study-panel">
      {mode === 'quiz' ? <QuizView {...props} /> : null}
      {mode === 'identify' ? <IdentifyView {...props} /> : null}
      {mode === 'flashcards' ? <FlashcardsView {...props} /> : null}
      <p className="study-notice">{REVIEW_NOTICE}</p>
    </div>
  );
}

export interface StudyModeTabsProps {
  readonly mode: StudyMode;
  readonly onChange: (mode: StudyMode) => void;
  readonly idPrefix: string;
}

/** Radio-group mode switch (arrow keys move between modes). */
export function StudyModeTabs({ mode, onChange, idPrefix }: StudyModeTabsProps) {
  return (
    <div className="study-mode-tabs" role="radiogroup" aria-label="Study mode">
      {STUDY_MODES.map((m, i) => (
        <button
          key={m.id}
          id={`${idPrefix}-mode-${m.id}`}
          type="button"
          role="radio"
          aria-checked={mode === m.id}
          tabIndex={mode === m.id ? 0 : -1}
          className={mode === m.id ? 'study-mode-tab is-active' : 'study-mode-tab'}
          onClick={() => onChange(m.id)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            event.preventDefault();
            const next = STUDY_MODES[(i + (event.key === 'ArrowRight' ? 1 : STUDY_MODES.length - 1)) % STUDY_MODES.length];
            if (next) {
              onChange(next.id);
              document.getElementById(`${idPrefix}-mode-${next.id}`)?.focus();
            }
          }}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

export interface StudyListsProps {
  readonly index: AtlasIndex;
  readonly progress: StudyProgress;
  readonly scopeIds: readonly Id[];
  readonly onSelect: (structureId: Id) => void;
  readonly onReset: () => void;
}

/** Bookmarks, recently viewed and a progress summary for the left sidebar. */
export function StudyLists({ index, progress, scopeIds, onSelect, onReset }: StudyListsProps) {
  const studiedInScope = scopeIds.filter((id) => progress.studied[id] !== undefined).length;
  const lastQuiz = progress.quizHistory[0];
  const renderList = (ids: readonly Id[], empty: string) =>
    ids.length === 0 ? (
      <p className="sidebar-empty">{empty}</p>
    ) : (
      <ul className="study-list">
        {ids.filter((id) => index.structuresById.has(id)).map((id) => (
          <li key={id}>
            <button type="button" className="details-structure-btn" onClick={() => onSelect(id)}>
              {formatNodeLabel(id, index)}
            </button>
          </li>
        ))}
      </ul>
    );
  return (
    <section className="sidebar-section" aria-labelledby="study-lists-heading">
      <h2 id="study-lists-heading" className="sidebar-section-heading">
        My study
      </h2>
      <p className="study-progress-line">
        Studied {studiedInScope} of {scopeIds.length} structures in view
        {lastQuiz ? ` · last quiz ${lastQuiz.score}/${lastQuiz.total}` : ''}
      </p>
      <h3 className="study-list-heading">Bookmarks</h3>
      {renderList(progress.bookmarks, 'No bookmarks yet. Use "Bookmark" in the details panel.')}
      <h3 className="study-list-heading">Recently viewed</h3>
      {renderList(progress.recent.slice(0, 8), 'Nothing viewed yet.')}
      <button
        type="button"
        className="tool-btn study-reset"
        onClick={() => {
          if (window.confirm('Reset all study progress, bookmarks and quiz history stored in this browser?')) onReset();
        }}
      >
        Reset progress
      </button>
    </section>
  );
}
